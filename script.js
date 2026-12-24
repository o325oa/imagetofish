(() => {
  'use strict';

  const canvas = document.getElementById('oceanCanvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  const fileInput = document.getElementById('imageInput');
  const dropZone = document.getElementById('dropZone');
  const thresholdInput = document.getElementById('threshold');
  const thresholdValue = document.getElementById('thresholdValue');
  const addButton = document.getElementById('addFish');
  const clearButton = document.getElementById('clearScene');
  const sourcePreview = document.getElementById('sourcePreview');
  const previewRow = document.getElementById('previewRow');
  const fileName = document.getElementById('fileName');
  const previewStatus = document.getElementById('previewStatus');
  const uploadTitle = document.getElementById('uploadTitle');
  const uploadSub = document.getElementById('uploadSub');
  const removeImageButton = document.getElementById('removeImage');
  const fishCount = document.getElementById('fishCount');
  const sceneHint = document.getElementById('sceneHint');
  const toast = document.getElementById('toast');
  const progressBar = document.getElementById('scrollProgress');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isMobile = window.matchMedia('(max-width: 620px)').matches;

  let sourceImage = null;
  let sourceCanvas = null;
  let cutoutCanvas = null;
  let fish = [];
  let bubbles = [];
  let width = 0;
  let height = 0;
  let dpr = 1;
  let lastFrame = 0;
  let elapsed = 0;
  let toastTimer = 0;
  let scrollQueued = false;
  let objectUrl = null;
  let isProcessing = false;

  // Сообщение интерфейсу без alert и блокировки потока.
  function showToast(message) {
    toast.textContent = message;
    toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 3000);
  }

  // Подгоняем canvas под CSS-размер и плотность пикселей Retina.
  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bubbles = Array.from({ length: isMobile ? 24 : 48 }, () => createBubble(true));
    fish.forEach(item => {
      item.x = Math.min(Math.max(item.x, item.size), width - item.size);
      item.y = Math.min(Math.max(item.y, item.size), height - item.size);
    });
  }

  function createBubble(randomY = false) {
    return {
      x: Math.random() * width,
      y: randomY ? Math.random() * height : height + 10,
      radius: 1 + Math.random() * (isMobile ? 2 : 3.2),
      speed: 12 + Math.random() * 32,
      drift: 8 + Math.random() * 20,
      phase: Math.random() * Math.PI * 2,
      alpha: .12 + Math.random() * .28
    };
  }

  // Считываем фото локально. Для File используем object URL, CORS не требуется.
  async function loadFile(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Пожалуйста, выбери файл изображения.');
      return;
    }
    if (file.size > 18 * 1024 * 1024) {
      showToast('Файл слишком большой. Попробуй изображение до 18 МБ.');
      return;
    }
    isProcessing = true;
    addButton.disabled = true;
    uploadTitle.textContent = 'Загружаем изображение…';
    uploadSub.textContent = 'Подготавливаем рисунок к обработке';
    previewStatus.textContent = 'Читаем файл…';

    try {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = URL.createObjectURL(file);
      const image = new Image();
      image.decoding = 'async';
      image.src = objectUrl;
      await image.decode();

      // Уменьшаем большие фото, чтобы обработка пикселей не занимала лишнюю память.
      const maxSide = 1000;
      const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
      sourceCanvas = document.createElement('canvas');
      sourceCanvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      sourceCanvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const sourceCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
      sourceCtx.drawImage(image, 0, 0, sourceCanvas.width, sourceCanvas.height);
      sourceImage = image;

      sourcePreview.src = sourceCanvas.toDataURL('image/jpeg', .88);
      previewRow.hidden = false;
      fileName.textContent = file.name;
      uploadTitle.textContent = 'Рисунок загружен';
      uploadSub.textContent = 'Можно настроить вырезание и добавить в океан';
      previewStatus.textContent = `${sourceCanvas.width} × ${sourceCanvas.height} px`;
      processImage();
      addButton.disabled = false;
      showToast('Рисунок готов. Настрой чувствительность.');
    } catch (error) {
      console.error(error);
      showToast('Не удалось прочитать изображение. Попробуй другой файл.');
      uploadTitle.textContent = 'Загрузи свой рисунок';
      uploadSub.textContent = 'Перетащи фото сюда или нажми, чтобы выбрать';
    } finally {
      isProcessing = false;
    }
  }

  // Светлые пиксели считаем бумагой, тёмные сохраняем как рисунок.
  function processImage() {
    if (!sourceCanvas) return;
    const imageCanvas = document.createElement('canvas');
    imageCanvas.width = sourceCanvas.width;
    imageCanvas.height = sourceCanvas.height;
    const imageCtx = imageCanvas.getContext('2d', { willReadFrequently: true });
    imageCtx.drawImage(sourceCanvas, 0, 0);
    const imageData = imageCtx.getImageData(0, 0, imageCanvas.width, imageCanvas.height);
    const pixels = imageData.data;
    const threshold = Number(thresholdInput.value);

    for (let i = 0; i < pixels.length; i += 4) {
      const luminance = .299 * pixels[i] + .587 * pixels[i + 1] + .114 * pixels[i + 2];
      if (luminance > threshold) {
        pixels[i + 3] = 0;
      } else {
        // Мягкий переход на границе помогает избежать слишком «рубленого» края.
        const edgeStart = threshold - 18;
        if (luminance > edgeStart) {
          const alpha = (threshold - luminance) / 18;
          pixels[i + 3] = Math.round(pixels[i + 3] * Math.max(0, Math.min(1, alpha)));
        }
      }
    }
    imageCtx.putImageData(imageData, 0, 0);
    cutoutCanvas = imageCanvas;
    previewStatus.textContent = `Вырезано · чувствительность ${threshold}`;
    thresholdValue.textContent = threshold;
  }

  function addFishToScene() {
    if (!cutoutCanvas || isProcessing) {
      showToast('Сначала загрузи рисунок.');
      return;
    }
    if (fish.length >= 12) {
      showToast('В океане уже много обитателей — максимум 12.');
      return;
    }
    // Копируем результат, чтобы очистка исходного изображения не затронула спрайт.
    const sprite = document.createElement('canvas');
    sprite.width = cutoutCanvas.width;
    sprite.height = cutoutCanvas.height;
    sprite.getContext('2d').drawImage(cutoutCanvas, 0, 0);
    const baseSize = Math.min(width * .24, height * .32, 180);
    const ratio = sprite.width / sprite.height;
    const drawWidth = ratio >= 1 ? baseSize : baseSize * ratio;
    const drawHeight = ratio >= 1 ? baseSize / ratio : baseSize;
    fish.push({
      sprite,
      x: width * (.25 + Math.random() * .5),
      y: height * (.25 + Math.random() * .5),
      size: Math.max(drawWidth, drawHeight),
      drawWidth,
      drawHeight,
      speed: (25 + Math.random() * 35) * (Math.random() > .5 ? 1 : -1),
      phase: Math.random() * Math.PI * 2,
      frequency: 1.1 + Math.random() * .7,
      scale: .8 + Math.random() * .45,
      angle: 0,
      opacity: 0,
      born: elapsed
    });
    fishCount.textContent = fish.length;
    sceneHint.classList.add('is-hidden');
    showToast('Новый обитатель отправился плавать ✦');
  }

  function clearScene() {
    // Освобождаем ссылки на canvas-спрайты, чтобы сборщик мусора мог удалить их.
    fish.forEach(item => { item.sprite.width = 1; item.sprite.height = 1; });
    fish = [];
    fishCount.textContent = '0';
    sceneHint.classList.remove('is-hidden');
    showToast('Океан снова пуст. Время для нового рисунка.');
  }

  function removeCurrentImage() {
    sourceImage = null;
    sourceCanvas = null;
    cutoutCanvas = null;
    sourcePreview.removeAttribute('src');
    previewRow.hidden = true;
    fileInput.value = '';
    uploadTitle.textContent = 'Загрузи свой рисунок';
    uploadSub.textContent = 'Перетащи фото сюда или нажми, чтобы выбрать';
    addButton.disabled = true;
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
  }

  // Рисуем фон, световые лучи, синусоидальные волны и воздушные пузырьки.
  function drawOcean(time, delta) {
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, '#0b3550');
    gradient.addColorStop(.48, '#08263f');
    gradient.addColorStop(1, '#04121f');
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    // Лучи света сверху — тонкие полупрозрачные градиентные полосы.
    ctx.save();
    ctx.globalAlpha = .07;
    for (let i = 0; i < 5; i++) {
      const x = width * (.12 + i * .2) + Math.sin(time * .12 + i) * 25;
      const beam = ctx.createLinearGradient(x, 0, x + 80, height * .72);
      beam.addColorStop(0, '#8af6e7');
      beam.addColorStop(1, 'rgba(94,234,212,0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(x - 15, 0);
      ctx.lineTo(x + 35, 0);
      ctx.lineTo(x + 130, height * .75);
      ctx.lineTo(x + 15, height * .75);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    for (let layer = 0; layer < 3; layer++) {
      const baseY = height * (.72 + layer * .12);
      const amplitude = 10 + layer * 7;
      ctx.beginPath();
      ctx.moveTo(0, height);
      for (let x = 0; x <= width + 8; x += 8) {
        const y = baseY + Math.sin(x * .012 + time * (.35 + layer * .13)) * amplitude +
          Math.sin(x * .025 - time * .24 + layer) * amplitude * .38;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(width, height);
      ctx.closePath();
      ctx.fillStyle = ['rgba(18,103,127,.13)','rgba(20,128,142,.12)','rgba(94,234,212,.055)'][layer];
      ctx.fill();
    }

    bubbles.forEach(bubble => {
      bubble.y -= bubble.speed * delta;
      bubble.x += Math.sin(time * .7 + bubble.phase) * bubble.drift * delta * .25;
      if (bubble.y < -10) Object.assign(bubble, createBubble(false));
      ctx.beginPath();
      ctx.arc(bubble.x, bubble.y, bubble.radius, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(150,235,235,${bubble.alpha})`;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(bubble.x - bubble.radius * .25, bubble.y - bubble.radius * .25, bubble.radius * .22, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(220,255,250,${bubble.alpha * .7})`;
      ctx.fill();
    });

    // Виньетка мягко затемняет края сцены.
    const vignette = ctx.createRadialGradient(width * .5, height * .45, height * .12, width * .5, height * .45, width * .85);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,5,15,.42)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }

  function drawFish(time, delta) {
    fish.forEach(item => {
      item.x += item.speed * delta;
      if (item.x > width + item.drawWidth) item.speed = -Math.abs(item.speed);
      if (item.x < -item.drawWidth) item.speed = Math.abs(item.speed);

      const bob = Math.sin(time * item.frequency + item.phase) * 13;
      item.y += (Math.sin(time * item.frequency + item.phase) * 3) * delta;
      item.y = Math.max(item.drawHeight * .55, Math.min(height - item.drawHeight * .55, item.y));
      item.angle = Math.cos(time * item.frequency + item.phase) * .07;
      item.opacity = Math.min(1, (time - item.born) / .5);
      const breathing = 1 + Math.sin(time * 1.6 + item.phase) * .03;
      const direction = item.speed >= 0 ? 1 : -1;

      ctx.save();
      ctx.globalAlpha = item.opacity;
      ctx.translate(item.x, item.y + bob);
      ctx.rotate(item.angle);
      ctx.scale(direction * item.scale * breathing, item.scale * breathing);

      // Мягкая тень под персонажем.
      ctx.save();
      ctx.globalAlpha *= .22;
      ctx.filter = 'blur(10px)';
      ctx.fillStyle = '#00101a';
      ctx.beginPath();
      ctx.ellipse(0, item.drawHeight * .45, item.drawWidth * .42, item.drawHeight * .12, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.drawImage(item.sprite, -item.drawWidth / 2, -item.drawHeight / 2, item.drawWidth, item.drawHeight);
      ctx.restore();
    });
  }

  // Единый animation loop с deltaTime и паузой в скрытой вкладке.
  function animate(timestamp) {
    if (document.hidden) {
      lastFrame = timestamp;
      requestAnimationFrame(animate);
      return;
    }
    const delta = Math.min((timestamp - (lastFrame || timestamp)) / 1000, .04);
    lastFrame = timestamp;
    elapsed += delta;
    drawOcean(elapsed, delta);
    drawFish(elapsed, delta);
    requestAnimationFrame(animate);
  }

  // Плавно обновляем прогресс и параллакс одним кадром на scroll.
  function updateScrollEffects() {
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
    progressBar.style.width = `${maxScroll > 0 ? (window.scrollY / maxScroll) * 100 : 0}%`;
    document.querySelectorAll('.hero-orbit').forEach((layer, index) => {
      layer.style.transform = `translateY(${window.scrollY * (.08 + index * .035)}px)`;
    });
    scrollQueued = false;
  }

  window.addEventListener('scroll', () => {
    if (!scrollQueued) {
      scrollQueued = true;
      requestAnimationFrame(updateScrollEffects);
    }
  }, { passive: true });

  // Reveal срабатывает один раз; после появления элемент убирается из наблюдения.
  const revealObserver = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        const delay = Number(entry.target.dataset.delay || 0);
        entry.target.style.transitionDelay = `${delay}ms`;
        entry.target.classList.add('is-visible');
        revealObserver.unobserve(entry.target);
      }
    });
  }, { threshold: .2 });
  document.querySelectorAll('.reveal').forEach(element => {
    if (reducedMotion) element.classList.add('is-visible');
    else revealObserver.observe(element);
  });

  // Лёгкое магнитное движение кнопок только на устройствах с точным курсором.
  if (!reducedMotion && window.matchMedia('(pointer: fine)').matches) {
    document.querySelectorAll('.magnetic').forEach(button => {
      button.addEventListener('pointermove', event => {
        const rect = button.getBoundingClientRect();
        const x = (event.clientX - rect.left - rect.width / 2) * .08;
        const y = (event.clientY - rect.top - rect.height / 2) * .12;
        button.style.transform = `translate(${x}px,${y}px)`;
      });
      button.addEventListener('pointerleave', () => button.style.transform = '');
    });
  }

  fileInput.addEventListener('change', event => loadFile(event.target.files[0]));
  thresholdInput.addEventListener('input', () => {
    thresholdValue.textContent = thresholdInput.value;
    processImage();
  });
  addButton.addEventListener('click', addFishToScene);
  clearButton.addEventListener('click', clearScene);
  removeImageButton.addEventListener('click', removeCurrentImage);

  // Drag-and-drop поддерживает тот же путь загрузки, что и обычный input.
  ['dragenter', 'dragover'].forEach(type => dropZone.addEventListener(type, event => {
    event.preventDefault();
    dropZone.classList.add('is-dragging');
  }));
  ['dragleave', 'drop'].forEach(type => dropZone.addEventListener(type, event => {
    event.preventDefault();
    dropZone.classList.remove('is-dragging');
  }));
  dropZone.addEventListener('drop', event => {
    const file = event.dataTransfer.files && event.dataTransfer.files[0];
    loadFile(file);
  });

  window.addEventListener('resize', resizeCanvas, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) lastFrame = performance.now();
  });

  resizeCanvas();
  updateScrollEffects();
  requestAnimationFrame(animate);
})();
