/**
 * Offline-capable browser Media Studio engine:
 *   - Multi-slide timeline (images, videos, or procedural Persian poster templates)
 *   - Real Canvas frame renderer with 12 filter presets, 8 manual sliders, vignette,
 *     fade, flip/rotate, Ken Burns motion, optional text badge, RTL Persian typography & custom watermark
 *   - Real Web Audio API mixer with 5-band parametric Equalizer (BiquadFilterNode),
 *     EQ presets, fade-in/out, playback speed, video audio + background music + voiceover
 *   - Real-time MediaRecorder export to WebM (or MP4 where browser supports it)
 *   - PNG/JPEG poster image export
 */

export type StudioAspect = '9:16' | '1:1' | '16:9';
export type StudioFilter =
  | 'natural'
  | 'cinematic'
  | 'bw'
  | 'warm'
  | 'cool'
  | 'vivid'
  | 'vintage'
  | 'dramatic'
  | 'neon'
  | 'golden'
  | 'fade'
  | 'noir';
export type StudioTemplate = 'sunset' | 'ocean' | 'emerald' | 'royal' | 'minimal' | 'crimson' | 'obsidian';
export type StudioTextPos = 'top' | 'center' | 'bottom';
export type StudioMotion = 'none' | 'zoom-in' | 'zoom-out';
export type StudioEqPresetId = 'flat' | 'bass' | 'vocal' | 'pop' | 'rock' | 'cinema' | 'warm';

export interface StudioEqBand {
  freq: number;
  label: string;
  type: BiquadFilterType;
  gainDb: number; // -12 .. +12
}

export const STUDIO_EQ_FREQS: Array<{ freq: number; label: string; type: BiquadFilterType }> = [
  { freq: 60, label: '60Hz', type: 'lowshelf' },
  { freq: 230, label: '230Hz', type: 'peaking' },
  { freq: 910, label: '910Hz', type: 'peaking' },
  { freq: 3600, label: '3.6kHz', type: 'peaking' },
  { freq: 14000, label: '14kHz', type: 'highshelf' },
];

export const STUDIO_EQ_PRESETS: Array<{ id: StudioEqPresetId; label: string; gains: [number, number, number, number, number] }> = [
  { id: 'flat', label: 'فلت', gains: [0, 0, 0, 0, 0] },
  { id: 'bass', label: 'بیس قوی', gains: [7, 4, 0, -1, 1] },
  { id: 'vocal', label: 'وکال / پادکست', gains: [-3, 1, 5, 4, 1] },
  { id: 'pop', label: 'پاپ', gains: [-1, 3, 5, 3, -1] },
  { id: 'rock', label: 'راک', gains: [5, 2, -2, 3, 5] },
  { id: 'cinema', label: 'سینمایی', gains: [6, 3, 0, 2, 4] },
  { id: 'warm', label: 'گرم و آرام', gains: [4, 2, 0, -2, -3] },
];

export const DEFAULT_EQ_GAINS: [number, number, number, number, number] = [0, 0, 0, 0, 0];

export interface StudioSlide {
  id: string;
  kind: 'template' | 'image' | 'video';
  src?: string;
  template: StudioTemplate;
  title: string;
  subtitle: string;
  textColor: string;
  textPosition: StudioTextPos;
  textBox?: boolean;
  fontSize: number;
  durationSec: number;
  rotation?: 0 | 90 | 180 | 270;
  flipH?: boolean;
  flipV?: boolean;
  motion?: StudioMotion;
  playbackRate?: number;
}

export interface StudioColorSettings {
  filter: StudioFilter;
  brightness: number; // 50..150
  contrast: number; // 50..150
  saturation: number; // 0..200
  warmth?: number; // 0..100 (sepia)
  hueRotate?: number; // -180..180
  blur?: number; // 0..10 px
  vignette?: number; // 0..100
  fade?: number; // 0..60
}

export interface StudioAudioMix {
  musicUrl?: string;
  musicName?: string;
  musicVolume: number; // 0..1
  musicMuted: boolean;
  musicRate?: number; // 0.5..2
  musicFadeInSec?: number; // 0..4
  musicFadeOutSec?: number; // 0..4
  eqPreset?: StudioEqPresetId;
  eqGains?: [number, number, number, number, number];
  voiceUrl?: string;
  voiceName?: string;
  voiceVolume: number; // 0..1
  voiceMuted: boolean;
  videoVolume: number; // 0..1
  videoMuted: boolean;
}

export const STUDIO_DIMENSIONS: Record<StudioAspect, { width: number; height: number; label: string }> = {
  '9:16': { width: 720, height: 1280, label: 'ریلز (9:16)' },
  '1:1': { width: 1080, height: 1080, label: 'مربع (1:1)' },
  '16:9': { width: 1280, height: 720, label: 'افقی (16:9)' },
};

export const STUDIO_FILTERS: Array<{ id: StudioFilter; label: string; css: string }> = [
  { id: 'natural', label: 'طبیعی', css: '' },
  { id: 'cinematic', label: 'سینمایی', css: 'contrast(1.14) saturate(0.86) sepia(0.14)' },
  { id: 'bw', label: 'سیاه‌وسفید', css: 'grayscale(1) contrast(1.18)' },
  { id: 'warm', label: 'گرم', css: 'sepia(0.24) saturate(1.24) brightness(1.04)' },
  { id: 'cool', label: 'سرد', css: 'hue-rotate(16deg) saturate(1.08) brightness(0.98)' },
  { id: 'vivid', label: 'پویا', css: 'saturate(1.48) contrast(1.1)' },
  { id: 'vintage', label: 'نوستالژی', css: 'sepia(0.45) contrast(0.94) brightness(1.05)' },
  { id: 'dramatic', label: 'دراماتیک', css: 'contrast(1.32) saturate(0.75) brightness(0.92)' },
  { id: 'neon', label: 'نئون', css: 'saturate(1.85) contrast(1.2) hue-rotate(-14deg)' },
  { id: 'golden', label: 'طلایی', css: 'sepia(0.32) saturate(1.35) brightness(1.06)' },
  { id: 'fade', label: 'مات / نرم', css: 'contrast(0.84) brightness(1.1) saturate(0.82)' },
  { id: 'noir', label: 'نوآر', css: 'grayscale(1) contrast(1.45) brightness(0.9)' },
];

export const STUDIO_TEMPLATES: Record<StudioTemplate, { label: string; grad: [string, string, string]; defaultText: string }> = {
  ocean: { label: 'سپهر لاجوردی', grad: ['#0f172a', '#1d4ed8', '#0891b2'], defaultText: '#ffffff' },
  sunset: { label: 'طلوع پارسی', grad: ['#450a0a', '#c2410c', '#f59e0b'], defaultText: '#ffffff' },
  emerald: { label: 'سبز زمردی', grad: ['#064e3b', '#059669', '#10b981'], defaultText: '#ffffff' },
  royal: { label: 'شب کهکشانی', grad: ['#1e1b4b', '#4c1d95', '#0f766e'], defaultText: '#ffffff' },
  crimson: { label: 'انار شب', grad: ['#4c0519', '#be123c', '#f43f5e'], defaultText: '#ffffff' },
  obsidian: { label: 'مشکی لوکس', grad: ['#09090b', '#18181b', '#27272a'], defaultText: '#ffffff' },
  minimal: { label: 'مینیمال سفید', grad: ['#ffffff', '#f1f5f9', '#e2e8f0'], defaultText: '#0f172a' },
};

export function buildCssFilter(color: StudioColorSettings): string {
  const preset = STUDIO_FILTERS.find((f) => f.id === color.filter)?.css || '';
  const parts = [
    preset,
    `brightness(${Math.max(0.4, Math.min(1.8, color.brightness / 100)).toFixed(2)})`,
    `contrast(${Math.max(0.4, Math.min(1.8, color.contrast / 100)).toFixed(2)})`,
    `saturate(${Math.max(0, Math.min(2.2, color.saturation / 100)).toFixed(2)})`,
  ];
  if (color.warmth && color.warmth > 0) {
    parts.push(`sepia(${Math.min(1, color.warmth / 100).toFixed(2)})`);
  }
  if (color.hueRotate && color.hueRotate !== 0) {
    parts.push(`hue-rotate(${Math.round(color.hueRotate)}deg)`);
  }
  if (color.blur && color.blur > 0) {
    parts.push(`blur(${Math.min(10, color.blur).toFixed(1)}px)`);
  }
  return parts.filter(Boolean).join(' ');
}

export function totalTimelineDuration(slides: StudioSlide[]): number {
  return slides.reduce((sum, s) => sum + Math.max(1, Math.min(60, Number(s.durationSec) || 4)), 0);
}

export function findSlideAtTime(slides: StudioSlide[], timeSec: number): { slide: StudioSlide; index: number; localTime: number; progress: number } | null {
  if (!slides.length) return null;
  let elapsed = 0;
  for (let i = 0; i < slides.length; i += 1) {
    const dur = Math.max(1, Math.min(60, Number(slides[i].durationSec) || 4));
    if (timeSec < elapsed + dur || i === slides.length - 1) {
      const localTime = Math.max(0, Math.min(dur, timeSec - elapsed));
      return { slide: slides[i], index: i, localTime, progress: Math.min(1, localTime / dur) };
    }
    elapsed += dur;
  }
  const last = slides[slides.length - 1];
  return { slide: last, index: slides.length - 1, localTime: last.durationSec, progress: 1 };
}

/** Creates a 5-band Web Audio API equalizer chain attached to the given AudioContext. */
export function createEqFilterChain(
  audioCtx: AudioContext,
  gains: [number, number, number, number, number] = DEFAULT_EQ_GAINS
): { filters: BiquadFilterNode[]; input: AudioNode; output: AudioNode } {
  const filters = STUDIO_EQ_FREQS.map((spec, idx) => {
    const node = audioCtx.createBiquadFilter();
    node.type = spec.type;
    node.frequency.value = spec.freq;
    if (spec.type === 'peaking') node.Q.value = 1.1;
    node.gain.value = Math.max(-12, Math.min(12, Number(gains[idx]) || 0));
    return node;
  });
  for (let i = 0; i < filters.length - 1; i += 1) {
    filters[i].connect(filters[i + 1]);
  }
  return { filters, input: filters[0], output: filters[filters.length - 1] };
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLVideoElement,
  srcW: number,
  srcH: number,
  width: number,
  height: number,
  zoom = 1
) {
  if (!srcW || !srcH) return;
  const scale = Math.max(width / srcW, height / srcH) * zoom;
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
}

/** Draws a single composited studio frame onto the given 2D canvas context. */
export function drawStudioFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  slide: StudioSlide,
  color: StudioColorSettings,
  options: {
    watermark?: boolean;
    watermarkText?: string;
    mediaElement?: HTMLImageElement | HTMLVideoElement | null;
    progress?: number;
  } = {}
) {
  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // 1. Background visual with CSS filter + transform + Ken Burns motion
  ctx.filter = buildCssFilter(color);
  const el = options.mediaElement;
  const progress = Math.max(0, Math.min(1, options.progress || 0));
  const motion = slide.motion || 'zoom-in';
  const zoom = motion === 'none'
    ? 1
    : motion === 'zoom-out'
      ? 1.08 - progress * 0.08
      : 1 + progress * 0.06;

  if (el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0) {
    ctx.save();
    ctx.translate(width / 2, height / 2);
    if (slide.rotation) ctx.rotate((slide.rotation * Math.PI) / 180);
    ctx.scale(slide.flipH ? -1 : 1, slide.flipV ? -1 : 1);
    const swap = slide.rotation === 90 || slide.rotation === 270;
    drawCover(ctx, el, el.naturalWidth, el.naturalHeight, swap ? height : width, swap ? width : height, zoom);
    ctx.restore();
  } else if (el instanceof HTMLVideoElement && el.readyState >= 2 && el.videoWidth > 0) {
    ctx.save();
    ctx.translate(width / 2, height / 2);
    if (slide.rotation) ctx.rotate((slide.rotation * Math.PI) / 180);
    ctx.scale(slide.flipH ? -1 : 1, slide.flipV ? -1 : 1);
    const swap = slide.rotation === 90 || slide.rotation === 270;
    drawCover(ctx, el, el.videoWidth, el.videoHeight, swap ? height : width, swap ? width : height, zoom);
    ctx.restore();
  } else {
    const tpl = STUDIO_TEMPLATES[slide.template] || STUDIO_TEMPLATES.ocean;
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, tpl.grad[0]);
    grad.addColorStop(0.55, tpl.grad[1]);
    grad.addColorStop(1, tpl.grad[2]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    ctx.globalAlpha = 0.12;
    ctx.fillStyle = slide.template === 'minimal' ? '#2563eb' : '#ffffff';
    ctx.beginPath();
    ctx.arc(width * 0.18, height * 0.2, Math.min(width, height) * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(width * 0.86, height * 0.82, Math.min(width, height) * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.filter = 'none';

  // 1b. Optional Fade lift overlay
  if (color.fade && color.fade > 0) {
    ctx.fillStyle = `rgba(255, 255, 255, ${(Math.min(60, color.fade) / 220).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }

  // 1c. Optional Vignette radial darkening
  if (color.vignette && color.vignette > 0) {
    const strength = Math.min(1, color.vignette / 100) * 0.72;
    const r = Math.hypot(width, height) / 2;
    const vig = ctx.createRadialGradient(width / 2, height / 2, r * 0.35, width / 2, height / 2, r);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, `rgba(0,0,0,${strength.toFixed(3)})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);
  }

  // 2. Soft dark scrim for readability on photo/video backgrounds
  const hasText = Boolean(slide.title.trim() || slide.subtitle.trim());
  if (hasText && slide.kind !== 'template' && !slide.textBox) {
    const scrimGrad = ctx.createLinearGradient(0, height * 0.45, 0, height);
    scrimGrad.addColorStop(0, 'rgba(0,0,0,0.0)');
    scrimGrad.addColorStop(1, 'rgba(0,0,0,0.68)');
    ctx.fillStyle = scrimGrad;
    ctx.fillRect(0, 0, width, height);
  }

  // 3. RTL Persian title & subtitle overlay
  if (hasText) {
    ctx.direction = 'rtl';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const scaleFactor = Math.min(width, height) / 720;
    const titleSize = Math.round(Math.max(24, slide.fontSize) * scaleFactor);
    const subSize = Math.round(titleSize * 0.56);
    const maxW = width * 0.84;

    ctx.font = `800 ${titleSize}px Vazirmatn, Tahoma, sans-serif`;
    const titleLines = slide.title.trim() ? wrapTextLines(ctx, slide.title.trim(), maxW) : [];

    ctx.font = `500 ${subSize}px Vazirmatn, Tahoma, sans-serif`;
    const subLines = slide.subtitle.trim() ? wrapTextLines(ctx, slide.subtitle.trim(), maxW) : [];

    const titleLH = titleSize * 1.38;
    const subLH = subSize * 1.5;
    const gap = titleLines.length && subLines.length ? titleSize * 0.35 : 0;
    const blockH = titleLines.length * titleLH + gap + subLines.length * subLH;

    const anchorY =
      slide.textPosition === 'top'
        ? height * 0.22
        : slide.textPosition === 'bottom'
          ? height * 0.78
          : height * 0.5;
    let y = anchorY - blockH / 2;

    if (slide.textBox) {
      const padX = Math.round(28 * scaleFactor);
      const padY = Math.round(18 * scaleFactor);
      ctx.fillStyle = slide.textColor.toLowerCase() === '#0f172a'
        ? 'rgba(255,255,255,0.82)'
        : 'rgba(15,23,42,0.68)';
      ctx.beginPath();
      ctx.roundRect(width / 2 - maxW / 2 - padX / 2, y - padY, maxW + padX, blockH + padY * 2, Math.round(22 * scaleFactor));
      ctx.fill();
    } else if (slide.textColor.toLowerCase() !== '#0f172a') {
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 3;
    }

    ctx.fillStyle = slide.textColor || '#ffffff';
    ctx.font = `800 ${titleSize}px Vazirmatn, Tahoma, sans-serif`;
    for (const line of titleLines) {
      ctx.fillText(line, width / 2, y + titleLH / 2, maxW);
      y += titleLH;
    }
    y += gap;
    ctx.globalAlpha = 0.92;
    ctx.font = `500 ${subSize}px Vazirmatn, Tahoma, sans-serif`;
    for (const line of subLines) {
      ctx.fillText(line, width / 2, y + subLH / 2, maxW);
      y += subLH;
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }

  // 4. Optional subtle brand watermark
  const wmLabel = (options.watermarkText || 'پاسارگاد').trim();
  if (options.watermark && wmLabel) {
    const pad = Math.round(Math.min(width, height) * 0.045);
    const pillH = Math.round(Math.min(width, height) * 0.055);
    ctx.font = `700 ${Math.round(pillH * 0.48)}px Vazirmatn, Tahoma, sans-serif`;
    const textW = ctx.measureText(wmLabel).width;
    const pillW = textW + pillH * 0.9;
    const x = width - pad - pillW;
    const y = pad;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
    ctx.beginPath();
    ctx.roundRect(x, y, pillW, pillH, pillH / 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.direction = 'rtl';
    ctx.fillText(wmLabel, x + pillW / 2, y + pillH / 2 + 1);
  }

  ctx.restore();
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image_load_failed'));
    img.src = src;
  });
}

function loadVideo(src: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.playsInline = true;
    video.muted = false;
    video.preload = 'auto';
    video.onloadeddata = () => resolve(video);
    video.onerror = () => reject(new Error('video_load_failed'));
    video.src = src;
  });
}

export async function exportStudioImage(
  slide: StudioSlide,
  aspect: StudioAspect,
  color: StudioColorSettings,
  options: { watermark?: boolean; watermarkText?: string; mimeType?: 'image/png' | 'image/jpeg' } = {}
): Promise<{ blob: Blob; dataUrl: string }> {
  const { width, height } = STUDIO_DIMENSIONS[aspect];
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas در این مرورگر در دسترس نیست.');

  let mediaEl: HTMLImageElement | HTMLVideoElement | null = null;
  if (slide.kind === 'image' && slide.src) {
    mediaEl = await loadImage(slide.src).catch(() => null);
  } else if (slide.kind === 'video' && slide.src) {
    const v = await loadVideo(slide.src).catch(() => null);
    if (v) {
      v.currentTime = Math.min(0.2, v.duration || 0);
      await new Promise((r) => {
        v.onseeked = () => r(null);
        window.setTimeout(() => r(null), 500);
      });
      mediaEl = v;
    }
  }

  drawStudioFrame(ctx, width, height, slide, color, {
    watermark: options.watermark,
    watermarkText: options.watermarkText,
    mediaElement: mediaEl,
    progress: 0.25,
  });

  const mimeType = options.mimeType || 'image/png';
  const dataUrl = canvas.toDataURL(mimeType, mimeType === 'image/jpeg' ? 0.92 : undefined);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('خروجی تصویر ساخته نشد.'))),
      mimeType,
      mimeType === 'image/jpeg' ? 0.92 : undefined
    );
  });
  return { blob, dataUrl };
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
}

/**
 * Renders the full multi-slide timeline + mixed audio tracks (video audio,
 * background music with 5-band Equalizer & fade-in/out, voiceover) into a downloadable video Blob.
 */
export async function renderStudioVideo(params: {
  slides: StudioSlide[];
  aspect: StudioAspect;
  color: StudioColorSettings;
  audioMix: StudioAudioMix;
  watermark?: boolean;
  watermarkText?: string;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<{ blob: Blob; mimeType: string; durationSec: number }> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('مرورگر شما از ضبط و خروجی ویدئو (MediaRecorder) پشتیبانی نمی‌کند.');
  }
  if (!params.slides.length) {
    throw new Error('حداقل یک اسلاید یا رسانه به تایم‌لاین اضافه کنید.');
  }

  const { width, height } = STUDIO_DIMENSIONS[params.aspect];
  const totalSec = totalTimelineDuration(params.slides);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas در این مرورگر در دسترس نیست.');

  const loadedImages = new Map<string, HTMLImageElement>();
  const loadedVideos = new Map<string, HTMLVideoElement>();
  for (const slide of params.slides) {
    if (slide.kind === 'image' && slide.src && !loadedImages.has(slide.id)) {
      const img = await loadImage(slide.src).catch(() => null);
      if (img) loadedImages.set(slide.id, img);
    } else if (slide.kind === 'video' && slide.src && !loadedVideos.has(slide.id)) {
      const vid = await loadVideo(slide.src).catch(() => null);
      if (vid) {
        vid.playbackRate = Math.max(0.5, Math.min(2, slide.playbackRate || 1));
        loadedVideos.set(slide.id, vid);
      }
    }
  }

  // Build Web Audio mixer graph with real 5-band Equalizer + Fade In/Out
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  const audioCtx = AudioCtx ? new AudioCtx() : null;
  const dest = audioCtx?.createMediaStreamDestination() || null;

  const musicEl = params.audioMix.musicUrl ? new Audio(params.audioMix.musicUrl) : null;
  const voiceEl = params.audioMix.voiceUrl ? new Audio(params.audioMix.voiceUrl) : null;

  if (audioCtx && dest) {
    if (audioCtx.state === 'suspended') await audioCtx.resume().catch(() => {});
    if (musicEl && !params.audioMix.musicMuted && params.audioMix.musicVolume > 0) {
      musicEl.crossOrigin = 'anonymous';
      musicEl.loop = true;
      musicEl.playbackRate = Math.max(0.5, Math.min(2, params.audioMix.musicRate || 1));
      const src = audioCtx.createMediaElementSource(musicEl);
      const eq = createEqFilterChain(audioCtx, params.audioMix.eqGains || DEFAULT_EQ_GAINS);
      const gain = audioCtx.createGain();
      const targetVol = params.audioMix.musicVolume;
      const now = audioCtx.currentTime;
      const fadeIn = Math.max(0, Math.min(totalSec / 2, params.audioMix.musicFadeInSec || 0));
      const fadeOut = Math.max(0, Math.min(totalSec / 2, params.audioMix.musicFadeOutSec || 0));
      if (fadeIn > 0.05) {
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(targetVol, now + fadeIn);
      } else {
        gain.gain.setValueAtTime(targetVol, now);
      }
      if (fadeOut > 0.05) {
        gain.gain.setValueAtTime(targetVol, Math.max(now + fadeIn, now + totalSec - fadeOut));
        gain.gain.linearRampToValueAtTime(0.001, now + totalSec);
      }
      src.connect(eq.input);
      eq.output.connect(gain);
      gain.connect(dest);
    }
    if (voiceEl && !params.audioMix.voiceMuted && params.audioMix.voiceVolume > 0) {
      voiceEl.crossOrigin = 'anonymous';
      const src = audioCtx.createMediaElementSource(voiceEl);
      const gain = audioCtx.createGain();
      gain.gain.value = params.audioMix.voiceVolume;
      src.connect(gain);
      gain.connect(dest);
    }
    for (const vid of loadedVideos.values()) {
      vid.muted = params.audioMix.videoMuted || params.audioMix.videoVolume <= 0;
      if (!vid.muted) {
        try {
          const src = audioCtx.createMediaElementSource(vid);
          const gain = audioCtx.createGain();
          gain.gain.value = params.audioMix.videoVolume;
          src.connect(gain);
          gain.connect(dest);
        } catch {
          // Video track has no audio or CORS restricted
        }
      }
    }
  }

  const canvasStream = canvas.captureStream(30);
  const tracks = [
    ...canvasStream.getVideoTracks(),
    ...(dest ? dest.stream.getAudioTracks() : []),
  ];
  const combinedStream = new MediaStream(tracks);
  const mimeType = pickRecorderMimeType();
  const recorder = new MediaRecorder(
    combinedStream,
    mimeType ? { mimeType, videoBitsPerSecond: 2_800_000 } : { videoBitsPerSecond: 2_800_000 }
  );

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const cleanup = () => {
    musicEl?.pause();
    voiceEl?.pause();
    for (const v of loadedVideos.values()) v.pause();
    canvasStream.getTracks().forEach((t) => t.stop());
    void audioCtx?.close().catch(() => {});
  };

  return new Promise((resolve, reject) => {
    let activeVideoId: string | null = null;
    let rafId = 0;
    const startedAt = performance.now();

    const abortHandler = () => {
      cancelAnimationFrame(rafId);
      if (recorder.state !== 'inactive') recorder.stop();
      cleanup();
      reject(new Error('خروجی ویدئو لغو شد.'));
    };
    params.signal?.addEventListener('abort', abortHandler, { once: true });

    recorder.onerror = () => {
      cancelAnimationFrame(rafId);
      cleanup();
      reject(new Error('خطا در ضبط خروجی ویدئو.'));
    };

    recorder.onstop = () => {
      params.signal?.removeEventListener('abort', abortHandler);
      cleanup();
      const finalMime = recorder.mimeType || mimeType || 'video/webm';
      resolve({
        blob: new Blob(chunks, { type: finalMime }),
        mimeType: finalMime,
        durationSec: totalSec,
      });
    };

    recorder.start(200);
    if (musicEl && !params.audioMix.musicMuted) void musicEl.play().catch(() => {});
    if (voiceEl && !params.audioMix.voiceMuted) void voiceEl.play().catch(() => {});

    const tick = () => {
      if (params.signal?.aborted) return;
      const elapsedSec = (performance.now() - startedAt) / 1000;
      const pct = Math.min(100, Math.round((elapsedSec / totalSec) * 100));
      params.onProgress?.(pct);

      if (elapsedSec >= totalSec) {
        if (recorder.state !== 'inactive') recorder.stop();
        return;
      }

      const info = findSlideAtTime(params.slides, elapsedSec);
      if (info) {
        if (info.slide.kind === 'video') {
          const vid = loadedVideos.get(info.slide.id);
          if (vid && activeVideoId !== info.slide.id) {
            if (activeVideoId) loadedVideos.get(activeVideoId)?.pause();
            activeVideoId = info.slide.id;
            vid.currentTime = 0;
            void vid.play().catch(() => {});
          }
          drawStudioFrame(ctx, width, height, info.slide, params.color, {
            watermark: params.watermark,
            watermarkText: params.watermarkText,
            mediaElement: vid || null,
            progress: info.progress,
          });
        } else {
          if (activeVideoId) {
            loadedVideos.get(activeVideoId)?.pause();
            activeVideoId = null;
          }
          drawStudioFrame(ctx, width, height, info.slide, params.color, {
            watermark: params.watermark,
            watermarkText: params.watermarkText,
            mediaElement: loadedImages.get(info.slide.id) || null,
            progress: info.progress,
          });
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  });
}

export function createSlideId(): string {
  return `sld-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function parseStoryboardJson(raw: string): Array<{ title: string; subtitle: string; durationSec: number; template: StudioTemplate }> {
  const cleaned = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const parsed = JSON.parse(cleaned) as { scenes?: Array<Record<string, unknown>> };
  const scenes = Array.isArray(parsed?.scenes) ? parsed.scenes : [];
  const validTemplates = new Set<StudioTemplate>(['sunset', 'ocean', 'emerald', 'royal', 'crimson', 'obsidian', 'minimal']);
  return scenes
    .map((s) => {
      const rawTpl = String(s.template || 'ocean').toLowerCase() as StudioTemplate;
      return {
        title: String(s.title || '').trim().slice(0, 80),
        subtitle: String(s.subtitle || '').trim().slice(0, 160),
        durationSec: Math.min(15, Math.max(2, Number(s.durationSec) || 4)),
        template: validTemplates.has(rawTpl) ? rawTpl : 'ocean',
      };
    })
    .filter((s) => s.title || s.subtitle);
}
