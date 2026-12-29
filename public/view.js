import { locales, messages } from './i18n.js';

const exampleSource = '/assets/unicorn-example-shoes.png';
const example = new Image();
example.src = exampleSource;

function element(tag, classes, children = []) {
  const node = document.createElement(tag);
  node.className = classes;
  node.append(...children);
  return node;
}

function translate(node, key) {
  node.replaceChildren(...locales.map(({ lang, dir }, index) => {
    const span = document.createElement('span');
    span.lang = lang;
    span.dir = dir;
    span.textContent = messages[key][index];
    return span;
  }));
  return node;
}

function words(tag, key, classes = '') {
  return translate(element(tag, `languages ${classes}`), key);
}

function decoration(name) {
  const shape = element('span', name);
  shape.setAttribute('aria-hidden', 'true');
  return shape;
}

function picture(image, key, classes) {
  image.className = classes;
  image.alt = '';
  const label = words('span', key, 'visually-hidden');
  label.id = `image-label-${crypto.randomUUID()}`;
  image.setAttribute('aria-labelledby', label.id);
  return [image, label];
}

function buttonCue(key) {
  const button = decoration('physical-button');
  button.append(decoration('button-cap'), decoration('button-arrow'));
  return element('div', 'button-cue', [button, words('p', key, 'cue-copy')]);
}

function recordingVisual() {
  const wave = decoration('wave');
  for (let index = 0; index < 17; index++) {
    const bar = element('i', '');
    bar.style.setProperty('--bar-number', index);
    bar.style.setProperty('--bar-size', 0.22 + 0.78 * Math.sin(Math.PI * (index + 1) / 18) ** 2);
    wave.append(bar);
  }
  const number = element('span', 'countdown-number', ['…']);
  number.lang = 'en';
  const dial = element('div', 'countdown-dial', [
    element('div', 'countdown-face', [number, words('span', 'seconds', 'seconds')]),
  ]);
  return { number, dial, wave, node: element('div', 'recording-visual', [dial, wave]) };
}

function shoeDrawing() {
  const canvas = element('canvas', 'shoe-drawing');
  canvas.width = 600;
  canvas.height = 420;
  canvas.setAttribute('aria-hidden', 'true');
  const context = canvas.getContext('2d');
  if (!context) return canvas;

  context.scale(2, 2);
  context.lineJoin = 'round';
  context.lineCap = 'round';
  const paths = {
    upper: 'M28 143 C31 130 42 128 63 120 C83 112 98 87 112 53 C121 31 141 41 151 63 L168 81 C186 101 196 104 218 91 L232 72 C239 61 251 62 255 76 L272 141 C277 153 273 163 259 167 L49 167 C36 166 26 158 28 143 Z',
    sole: 'M28 143 C68 152 103 150 147 147 L224 142 Q252 141 271 138 L276 152 Q280 169 263 174 L50 178 Q21 178 24 159 Z',
    details: 'M58 123 Q80 118 99 135 M103 80 Q129 94 153 83 M92 98 Q118 113 143 102 M81 112 Q105 127 129 120 M161 93 Q180 131 224 123 L246 113 M235 73 Q237 99 260 99 M46 164 L51 173 M70 164 L75 173 M94 164 L99 172 M218 158 L223 168 M243 156 L248 166',
  };

  for (const [key, data] of Object.entries(paths)) {
    const path = new Path2D(data);
    context.lineWidth = key === 'details' ? 3 : 4;
    context.strokeStyle = key === 'details' ? '#8b6bdc' : '#613cc7';
    if (key !== 'details') {
      context.fillStyle = key === 'upper' ? '#f6f1ff' : '#dbccff';
      context.fill(path);
    }
    context.stroke(path);
  }
  return canvas;
}

function processingVisual() {
  return element('div', 'processing-visual', [
    decoration('orbit orbit-outer'),
    decoration('orbit orbit-inner'),
    element('div', 'shoe-blueprint', [shoeDrawing(), decoration('scan-line')]),
    decoration('spark drawing-spark'),
    decoration('spark drawing-spark-secondary'),
  ]);
}

function noticeVisual(state) {
  const symbol = state === 'incomplete' ? shoeDrawing() : decoration(`notice-symbol notice-symbol-${state}`);
  return element('div', 'notice-visual', [
    decoration('orbit orbit-outer'),
    decoration('orbit orbit-inner'),
    element('div', 'notice-tile', [symbol]),
  ]);
}

export function createView() {
  const stage = document.querySelector('#stage');
  const story = document.querySelector('#story');
  const visual = document.querySelector('#visual');
  const galleryTitle = document.querySelector('#gallery-title');
  const shelf = document.querySelector('#gallery-shelf');
  const logo = document.querySelector('.museum-logo');
  logo.alt = messages.museum.join(' / ');
  document.title = messages.title.join(' · ');
  translate(galleryTitle, 'gallery');

  let state;
  let galleryEntries = [];
  let currentImageId;
  let brokenImages = new Set();
  let gallerySignature;
  let recorder;
  let recordStatus;
  let lastSecond;

  function drawGallery() {
    const styles = getComputedStyle(shelf);
    const gap = parseFloat(styles.columnGap);
    const tileWidth = Math.min(shelf.clientHeight, shelf.clientWidth);
    const fits = tileWidth > 0 ? Math.floor((shelf.clientWidth + gap) / (tileWidth + gap)) : 0;
    const visible = galleryEntries
      .filter(entry => entry.id !== currentImageId && !brokenImages.has(entry.id))
      .slice(0, fits);
    const emptyKey = state === 'result' && galleryEntries.length === 1 ? 'galleryFirst' : 'galleryEmpty';
    const signature = `${visible.map(entry => entry.id).join(' ')} ${emptyKey}`;
    if (signature === gallerySignature) return;
    gallerySignature = signature;

    if (!visible.length) {
      shelf.replaceChildren(element('div', 'gallery-empty', [
        element('span', 'empty-tile', [decoration('spark')]),
        words('p', emptyKey, 'empty-copy'),
      ]));
      return;
    }

    const thumbnails = visible.map(entry => {
      const image = new Image();
      image.decoding = 'async';
      image.addEventListener('error', () => {
        if (!galleryEntries.some(item => item.id === entry.id)) return;
        brokenImages.add(entry.id);
        drawGallery();
      }, { once: true });
      image.src = entry.url;
      return element('div', 'thumbnail', picture(image, 'previousImage', 'thumbnail-image'));
    });
    shelf.replaceChildren(...thumbnails);
  }

  new ResizeObserver(drawGallery).observe(shelf);

  function setGallery(entries) {
    galleryEntries = entries;
    const ids = new Set(entries.map(entry => entry.id));
    brokenImages = new Set([...brokenImages].filter(id => ids.has(id)));
    drawGallery();
  }

  function show(next, result) {
    state = next;
    currentImageId = result?.id;
    stage.dataset.state = state;
    stage.removeAttribute('data-recording');
    recorder = recordStatus = null;
    lastSecond = undefined;
    const headline = { welcome: 'title', recording: 'describe', processing: 'processing',
      result: 'result', invalid: 'invalid', inappropriate: 'inappropriate', incomplete: 'incomplete', error: 'error' }[state];
    const storyNodes = [];
    let artwork;

    if (state === 'recording') {
      recordStatus = words('div', 'ready', 'record-status');
      recordStatus.setAttribute('role', 'status');
      storyNodes.push(recordStatus);
    }

    const title = words('h1', headline, 'headline');
    title.id = 'state-title';
    stage.setAttribute('aria-labelledby', title.id);
    storyNodes.push(title);

    if (state === 'welcome') {
      storyNodes.push(buttonCue('welcome'));
      const exampleImage = example.cloneNode();
      artwork = element('figure', 'picture-frame', [
        element('div', 'picture-well', picture(exampleImage, 'example', 'shoe-photo')),
        words('figcaption', 'example', 'picture-caption'),
      ]);
    } else if (state === 'recording') {
      storyNodes.push(words('p', 'inspiration', 'story-detail'));
      recorder = recordingVisual();
      artwork = recorder.node;
    } else if (state === 'processing') {
      storyNodes.push(words('p', 'processingDetail', 'story-detail'));
      artwork = processingVisual();
    } else if (state === 'result') {
      storyNodes.push(buttonCue('again'));
      artwork = element('figure', 'picture-frame result-frame', [
        element('div', 'picture-well', picture(result.image, 'result', 'shoe-photo')),
      ]);
    } else if (['invalid', 'inappropriate', 'incomplete'].includes(state)) {
      storyNodes.push(buttonCue('retry'));
      artwork = noticeVisual(state);
    } else {
      storyNodes.push(words('p', 'recover', 'story-detail'));
      artwork = noticeVisual(state);
    }

    story.replaceChildren(...storyNodes);
    visual.replaceChildren(artwork);
    drawGallery();
  }

  function updateRecording(remaining, duration, level) {
    if (!recorder) return;
    const seconds = Math.ceil(remaining / 1000);
    if (seconds !== lastSecond) {
      recorder.number.textContent = seconds;
      lastSecond = seconds;
    }
    recorder.dial.style.setProperty('--progress', `${remaining / duration}turn`);
    recorder.wave.style.setProperty('--voice', Math.min(1, level * 9));
  }

  function startRecording(seconds) {
    if (!recorder) return;
    stage.setAttribute('data-recording', '');
    translate(recordStatus, 'recording');
    updateRecording(seconds * 1000, seconds * 1000, 0);
  }

  return { show, startRecording, updateRecording, setGallery };
}
