import * as THREE from 'three';
import { getKitColor, type PlayerProfile } from '../../shared/multiplayer';

export function createPitchTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const w = 1536;
  const h = 1536;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = 512;
  rCanvas.height = 512;
  const rCtx = rCanvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = 512;
  bCanvas.height = 512;
  const bCtx = bCanvas.getContext('2d')!;

  const wx = (x: number) => ((x + 36) / 72) * w;
  const wz = (z: number) => ((z + 12) / 48) * h;

  // Base deep realistic night-match ryegrass
  ctx.fillStyle = '#184422';
  ctx.fillRect(0, 0, w, h);

  rCtx.fillStyle = '#b4b4b4';
  rCtx.fillRect(0, 0, 512, 512);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 512, 512);

  // Authentic mowed stripes (alternating grass lay directions)
  for (let z = -12; z < 36; z += 4.5) {
    const idx = Math.floor((z + 12) / 4.5);
    const y0 = wz(z);
    const y1 = wz(z + 4.5);
    ctx.fillStyle = idx % 2 === 0 ? '#1f5328' : '#163f20';
    ctx.fillRect(0, y0, w, y1 - y0);

    // Subtle sheen shift from dew + grass blade lay direction
    rCtx.fillStyle = idx % 2 === 0 ? '#9c9c9c' : '#c6c6c6';
    rCtx.fillRect(0, (y0 / h) * 512, 512, ((y1 - y0) / h) * 512);
  }

  // Organic grass clumps & subtle tonal richness
  for (let i = 0; i < 42000; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const tone = Math.random();
    if (tone > 0.65) {
      ctx.fillStyle = 'rgba(88, 152, 74, 0.08)';
    } else if (tone > 0.3) {
      ctx.fillStyle = 'rgba(14, 38, 18, 0.11)';
    } else {
      ctx.fillStyle = 'rgba(62, 110, 48, 0.07)';
    }
    ctx.fillRect(x, y, 2, 3);
  }

  // Crisp grass blade bump relief map
  for (let i = 0; i < 38000; i++) {
    const bx = Math.random() * 512;
    const by = Math.random() * 512;
    const v = 90 + Math.floor(Math.random() * 90);
    bCtx.fillStyle = `rgb(${v},${v},${v})`;
    bCtx.fillRect(bx, by, 1.5, 2.5);
  }

  // Subtle authentic soil/wear patches around penalty spot & goal mouth
  const addWear = (cx: number, cz: number, rx: number, rz: number, alpha: number) => {
    const g = ctx.createRadialGradient(wx(cx), wz(cz), 3, wx(cx), wz(cz), rx);
    g.addColorStop(0, `rgba(92, 79, 54, ${alpha})`);
    g.addColorStop(0.55, `rgba(68, 72, 42, ${alpha * 0.45})`);
    g.addColorStop(1, 'rgba(68, 72, 42, 0)');
    ctx.save();
    ctx.translate(wx(cx), wz(cz));
    ctx.scale(1, rz / rx);
    ctx.translate(-wx(cx), -wz(cz));
    ctx.fillStyle = g;
    ctx.fillRect(wx(cx) - rx, wz(cz) - rx, rx * 2, rx * 2);
    ctx.restore();
  };
  addWear(0, 11.0, 26, 18, 0.3);
  addWear(0, 0.65, 90, 34, 0.25);

  // Subtle cleat scuff marks near penalty spot
  ctx.fillStyle = 'rgba(42, 36, 24, 0.28)';
  for (let i = 0; i < 18; i++) {
    ctx.fillRect(
      wx((Math.random() - 0.5) * 1.4),
      wz(11.0 + Math.random() * 1.1),
      3,
      5
    );
  }

  // Soft realistic painted chalk lines (with grass bleeding softly through edges)
  ctx.strokeStyle = 'rgba(238, 242, 240, 0.88)';
  ctx.lineWidth = 4.6;
  ctx.lineCap = 'square';

  ctx.beginPath();
  ctx.moveTo(wx(-34), wz(0));
  ctx.lineTo(wx(34), wz(0));
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(wx(-34), wz(0));
  ctx.lineTo(wx(-34), wz(36));
  ctx.moveTo(wx(34), wz(0));
  ctx.lineTo(wx(34), wz(36));
  ctx.stroke();

  ctx.strokeRect(wx(-9.16), wz(0), wx(9.16) - wx(-9.16), wz(5.5) - wz(0));
  ctx.strokeRect(wx(-20.16), wz(0), wx(20.16) - wx(-20.16), wz(16.5) - wz(0));

  // Regulation D-arc
  const spotX = wx(0);
  const spotY = wz(11.0);
  const radX = wx(9.15) - wx(0);
  const radY = wz(11.0 + 9.15) - wz(11.0);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, wz(16.5), w, h - wz(16.5));
  ctx.clip();
  ctx.beginPath();
  ctx.ellipse(spotX, spotY, radX, radY, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Slightly raised chalk penalty spot
  ctx.fillStyle = 'rgba(245, 247, 246, 0.94)';
  ctx.beginPath();
  ctx.ellipse(spotX, spotY, 6.2, 6.8, 0, 0, Math.PI * 2);
  ctx.fill();

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.anisotropy = maxAnisotropy;

  return { map, roughnessMap, bumpMap };
}

export function createBallTexture(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;

  ctx.fillStyle = '#eceef0';
  ctx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#dcdcdc';
  bCtx.fillRect(0, 0, size, size);

  // Subtle dimpled micro-texture like modern thermally bonded match balls
  for (let y = 0; y < size; y += 4) {
    for (let x = 0; x < size; x += 4) {
      bCtx.fillStyle = '#bcbcbc';
      bCtx.fillRect(x, y, 2, 2);
    }
  }

  // Authentic panel star graphics (classic clean white/charcoal/deep navy Champions ball)
  const drawPanel = (cx: number, cy: number, r: number, fill: string, rim: string) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5 - Math.PI / 2;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = rim;
    ctx.stroke();
    ctx.restore();

    // Recessed seam groove in bump map
    bCtx.save();
    bCtx.translate(cx, cy);
    bCtx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5 - Math.PI / 2;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) bCtx.moveTo(x, y);
      else bCtx.lineTo(x, y);
    }
    bCtx.closePath();
    bCtx.lineWidth = 5;
    bCtx.strokeStyle = '#303030';
    bCtx.stroke();
    bCtx.restore();
  };

  const spots = [
    [128, 128], [384, 128], [256, 256], [0, 256], [512, 256],
    [128, 384], [384, 384], [256, 48], [256, 464],
  ];
  for (const [x, y] of spots) {
    drawPanel(x, y, 48, '#16212c', '#94a3b8');
    drawPanel(x, y, 22, '#0f172a', '#cbd5e1');
  }

  // Faint grass scuff marks for match-used realism
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = 'rgba(42, 72, 34, 0.08)';
    ctx.beginPath();
    ctx.ellipse(Math.random() * size, Math.random() * size, 12, 4, Math.random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.anisotropy = maxAnisotropy;

  return { map, bumpMap };
}

export function createJerseyTexture(
  profile: PlayerProfile,
  isKeeper: boolean,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const kit = getKitColor(profile.kitId);

  // Rich shaded fabric base
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, kit.primary);
  grad.addColorStop(0.6, kit.secondary);
  grad.addColorStop(1, kit.secondary);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle breathable mesh micro-perforation & woven texture
  for (let y = 0; y < h; y += 6) {
    for (let x = 0; x < w; x += 6) {
      ctx.fillStyle = 'rgba(0,0,0,0.045)';
      ctx.fillRect(x, y, 2, 2);
    }
  }

  // Natural athletic shoulder-blade & spine furrow shading (eliminates round tube look from rear view!)
  const spineGrad = ctx.createLinearGradient(236, 40, 276, 40);
  spineGrad.addColorStop(0, 'rgba(0,0,0,0)');
  spineGrad.addColorStop(0.5, 'rgba(0,0,0,0.12)');
  spineGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = spineGrad;
  ctx.fillRect(236, 20, 40, 390);

  const addFold = (x: number, y: number, r: number, a: number) => {
    const fg = ctx.createRadialGradient(x, y, 4, x, y, r);
    fg.addColorStop(0, `rgba(0,0,0,${a})`);
    fg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fg;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  addFold(180, 410, 95, 0.16);
  addFold(330, 400, 95, 0.16);
  addFold(256, 460, 120, 0.22);
  addFold(168, 125, 58, 0.14); // left scapular shadow
  addFold(344, 125, 58, 0.14); // right scapular shadow
  addFold(145, 220, 62, 0.12);
  addFold(365, 220, 62, 0.12);

  // Subtle fabric shoulder seam highlights
  ctx.fillStyle = 'rgba(255,255,255,0.09)';
  ctx.fillRect(140, 18, 232, 4);

  // Side ventilation seams
  ctx.fillStyle = kit.accent;
  ctx.globalAlpha = 0.28;
  ctx.fillRect(118, 0, 12, h);
  ctx.fillRect(382, 0, 12, h);
  ctx.globalAlpha = 1;

  // Collar trim & tucked lower hem shadow
  ctx.fillStyle = kit.accent;
  ctx.fillRect(0, 0, w, 16);
  ctx.fillStyle = 'rgba(0,0,0,0.34)';
  ctx.fillRect(0, h - 22, w, 22);

  // BACK SIDE (centered at x = 256): PLAYER NAME & BOLD PRINTED NUMBER
  const name = (profile.name || (isKeeper ? 'DARVOZABON' : 'O‘YINCHI'))
    .toUpperCase()
    .slice(0, 12);
  ctx.save();
  ctx.fillStyle = kit.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = kit.text === '#ffffff' ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.25)';
  ctx.shadowBlur = 5;
  ctx.font = `700 ${name.length > 9 ? 34 : 42}px "Barlow Condensed", sans-serif`;
  ctx.fillText(name, 256, 118);

  // Double-layer crisp vinyl heat-press number look
  ctx.font = '800 186px "Barlow Condensed", sans-serif';
  ctx.fillText(String(profile.number || (isKeeper ? 1 : 10)), 256, 286);
  ctx.restore();

  // FRONT SIDE (split around seam x = 0 / 512)
  ctx.save();
  ctx.fillStyle = kit.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 68px "Barlow Condensed", sans-serif';
  ctx.fillText(String(profile.number || (isKeeper ? 1 : 10)), 22, 182);
  ctx.fillText(String(profile.number || (isKeeper ? 1 : 10)), 490, 182);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createLedBoardTexture(
  leftName: string,
  rightName: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const w = 1024;
  const h = 84;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const bg = ctx.createLinearGradient(0, 0, w, 0);
  bg.addColorStop(0, '#041c14');
  bg.addColorStop(0.5, '#093424');
  bg.addColorStop(1, '#041c14');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = 'rgba(16, 185, 129, 0.55)';
  ctx.fillRect(0, 0, w, 3);
  ctx.fillRect(0, h - 3, w, 3);

  const label = `${leftName}   VS   ${rightName}   ·   PENALTI ARENA`;
  ctx.fillStyle = '#d1fae5';
  ctx.font = '700 36px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, w / 2, h / 2 + 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(4, 1);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createNameTagTexture(
  name: string,
  number: number,
  accentColor: string
): THREE.CanvasTexture {
  const w = 256;
  const h = 58;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(6, 13, 18, 0.84)';
  ctx.beginPath();
  ctx.roundRect(10, 10, w - 20, h - 20, 10);
  ctx.fill();

  ctx.fillStyle = accentColor;
  ctx.fillRect(10, h - 13, w - 20, 3);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const label = `${name.slice(0, 10).toUpperCase()}  #${number}`;
  ctx.fillText(label, w / 2, h / 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createRadialShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
  g.addColorStop(0.55, 'rgba(0, 0, 0, 0.24)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

export function createGlowSpriteTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255, 250, 232, 0.95)');
  g.addColorStop(0.28, 'rgba(255, 238, 198, 0.45)');
  g.addColorStop(1, 'rgba(255, 238, 198, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

export function createFaceTexture(baseSkin: string, hairColor: string, isKeeper: boolean): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseSkin;
  ctx.fillRect(0, 0, w, h);

  // Sphere UV seam: front (-Z) sits at u = 0.75 (x = 384) when rotated, so place face cleanly at u = 0.5 (x = 256) and rotate sphere!
  const cx = 256;

  // Soft natural forehead / cheekbone warm lighting
  const blush = ctx.createRadialGradient(cx - 52, 270, 8, cx - 52, 270, 56);
  blush.addColorStop(0, 'rgba(190, 92, 74, 0.16)');
  blush.addColorStop(1, 'rgba(190, 92, 74, 0)');
  ctx.fillStyle = blush;
  ctx.fillRect(cx - 110, 210, 120, 120);

  const blushR = ctx.createRadialGradient(cx + 52, 270, 8, cx + 52, 270, 56);
  blushR.addColorStop(0, 'rgba(190, 92, 74, 0.16)');
  blushR.addColorStop(1, 'rgba(190, 92, 74, 0)');
  ctx.fillStyle = blushR;
  ctx.fillRect(cx - 10, 210, 120, 120);

  // Soft athletic jawline & light stubble shadow
  const stubble = ctx.createRadialGradient(cx, 338, 12, cx, 332, 92);
  stubble.addColorStop(0, isKeeper ? 'rgba(42, 30, 24, 0.28)' : 'rgba(34, 24, 20, 0.22)');
  stubble.addColorStop(1, 'rgba(34, 24, 20, 0)');
  ctx.fillStyle = stubble;
  ctx.fillRect(cx - 100, 250, 200, 160);

  // Subtle eye socket shading
  for (const dir of [-1, 1]) {
    const ex = cx + dir * 40;
    const ey = 232;
    const sock = ctx.createRadialGradient(ex, ey, 6, ex, ey, 34);
    sock.addColorStop(0, 'rgba(72, 42, 28, 0.22)');
    sock.addColorStop(1, 'rgba(72, 42, 28, 0)');
    ctx.fillStyle = sock;
    ctx.fillRect(ex - 36, ey - 36, 72, 72);

    // Sclera
    ctx.fillStyle = '#edeae6';
    ctx.beginPath();
    ctx.ellipse(ex, ey, 16, 7.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Iris + pupil + subtle stadium catchlight
    ctx.fillStyle = isKeeper ? '#3a4a3e' : '#3d2817';
    ctx.beginPath();
    ctx.arc(ex, ey, 6.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#120e0c';
    ctx.beginPath();
    ctx.arc(ex, ey, 3.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath();
    ctx.arc(ex - 2, ey - 2, 1.5, 0, Math.PI * 2);
    ctx.fill();

    // Soft upper eyelid crease
    ctx.strokeStyle = 'rgba(42, 24, 16, 0.72)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(ex, ey - 1, 17, 7.5, 0, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();

    // Natural tapered eyebrows (soft arched stroke, no box bricks!)
    ctx.strokeStyle = hairColor;
    ctx.lineWidth = 8.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - dir * 18, ey - 19);
    ctx.quadraticCurveTo(ex + dir * 2, ey - 26, ex + dir * 22, ey - 17);
    ctx.stroke();
  }

  // Subtle nose bridge shading
  ctx.fillStyle = 'rgba(92, 54, 36, 0.14)';
  ctx.beginPath();
  ctx.ellipse(cx - 10, 266, 6, 22, 0.1, 0, Math.PI * 2);
  ctx.ellipse(cx + 10, 266, 6, 22, -0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(58, 32, 22, 0.35)';
  ctx.beginPath();
  ctx.ellipse(cx - 8, 286, 5, 3, 0, 0, Math.PI * 2);
  ctx.ellipse(cx + 8, 286, 5, 3, 0, 0, Math.PI * 2);
  ctx.fill();

  // Natural lips (determined calm focus)
  ctx.fillStyle = 'rgba(138, 74, 62, 0.6)';
  ctx.beginPath();
  ctx.ellipse(cx, 316, 21, 5.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(72, 34, 28, 0.65)';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(cx - 21, 316);
  ctx.quadraticCurveTo(cx, 319, cx + 21, 316);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

