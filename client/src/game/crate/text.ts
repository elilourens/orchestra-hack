import { CanvasTexture, LinearFilter, SRGBColorSpace, Sprite, SpriteMaterial } from 'three';

export interface TextStyle {
  color: string;
  glow: string;
  size: number;
  maxLines: number;
  worldHeight: number;
}

export function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const keep = lines.slice(0, maxLines);
    keep[maxLines - 1] = `${keep[maxLines - 1]!.replace(/[,.]?$/, '')}…`;
    return keep;
  }
  return lines;
}

export class TextSprite {
  readonly sprite: Sprite;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tex: CanvasTexture;
  private readonly style: TextStyle;
  private text = '\u0000';

  constructor(style: TextStyle, width = 1024) {
    this.style = style;
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = Math.ceil(style.size * 1.3 * style.maxLines + style.size * 0.6);
    this.ctx = this.canvas.getContext('2d')!;
    this.tex = new CanvasTexture(this.canvas);
    this.tex.colorSpace = SRGBColorSpace;
    this.tex.minFilter = LinearFilter;
    this.tex.generateMipmaps = false;
    const mat = new SpriteMaterial({ map: this.tex, transparent: true, depthWrite: false, depthTest: true, fog: false });
    this.sprite = new Sprite(mat);
    this.sprite.renderOrder = 10;
    const aspect = this.canvas.width / this.canvas.height;
    this.sprite.scale.set(style.worldHeight * aspect, style.worldHeight, 1);
    this.sprite.visible = false;
  }

  get value(): string {
    return this.text;
  }

  set(text: string): void {
    if (text === this.text) return;
    this.text = text;
    const { ctx, canvas, style } = this;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!text) {
      this.sprite.visible = false;
      this.tex.needsUpdate = true;
      return;
    }
    ctx.font = `600 ${style.size}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`;
    const maxChars = Math.max(8, Math.floor(canvas.width / (style.size * 0.52)));
    const lines = wrapLines(text, maxChars, style.maxLines);
    const lh = style.size * 1.3;
    const top = (canvas.height - lh * lines.length) / 2 + lh / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = style.glow;
    ctx.lineJoin = 'round';
    lines.forEach((line, i) => {
      const y = top + i * lh;
      ctx.shadowBlur = 0;
      ctx.lineWidth = Math.max(4, style.size * 0.16);
      ctx.strokeStyle = 'rgba(8,4,2,0.92)';
      ctx.strokeText(line, canvas.width / 2, y);
      ctx.shadowBlur = style.size * 0.45;
      ctx.fillStyle = style.color;
      ctx.fillText(line, canvas.width / 2, y);
    });
    this.tex.needsUpdate = true;
    this.sprite.visible = true;
  }

  dispose(): void {
    this.tex.dispose();
    this.sprite.material.dispose();
  }
}
