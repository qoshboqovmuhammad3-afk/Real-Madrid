import * as THREE from 'three';
import {
  createGlowSpriteTexture,
  createLedBoardTexture,
  createPitchTextures,
} from './textures';

export const GOAL_WIDTH = 7.32;
export const GOAL_HALF_W = GOAL_WIDTH / 2; // 3.66m
export const GOAL_HEIGHT = 2.44;
export const GOAL_DEPTH = 2.15;
export const PENALTY_SPOT_Z = 11.0;

interface NetRipple3D {
  u: number; // 0..1 across width
  v: number; // 0..1 bottom..top
  strength: number;
  age: number;
}

export class Stadium3D {
  public readonly group = new THREE.Group();
  private readonly backNetGeo: THREE.PlaneGeometry;
  private readonly backNetBasePos: Float32Array;
  private readonly leftNetGeo: THREE.PlaneGeometry;
  private readonly leftNetBasePos: Float32Array;
  private readonly rightNetGeo: THREE.PlaneGeometry;
  private readonly rightNetBasePos: Float32Array;
  private readonly roofNetGeo: THREE.PlaneGeometry;
  private readonly roofNetBasePos: Float32Array;
  private readonly netRipples: NetRipple3D[] = [];

  private readonly bonusRings: THREE.Mesh[] = [];
  private readonly defendGroups: THREE.Group[] = [];
  private readonly defendFills: THREE.Mesh[] = [];
  private readonly defendEdges: THREE.LineSegments[] = [];
  private readonly ledBoardMat: THREE.MeshBasicMaterial;
  private ledTex: THREE.CanvasTexture | null = null;
  private stadiumPhotoTex: THREE.Texture | null = null;
  private readonly maxAnisotropy: number;
  private lastLedKey = '';
  private disposed = false;
  private readonly flashSprites: { sprite: THREE.Sprite; phase: number; speed: number; threshold: number }[] = [];
  private readonly cornerFlags: THREE.Mesh[] = [];
  private goalFlashBoost = 0;
  private ambientTime = 0;

  constructor(maxAnisotropy: number) {
    this.maxAnisotropy = maxAnisotropy;

    // 1. Seamless extended horizon turf (eliminates harsh edges around pitch)
    const outerGround = new THREE.Mesh(
      new THREE.PlaneGeometry(240, 240),
      new THREE.MeshStandardMaterial({
        color: 0x0b2413,
        roughness: 0.96,
        metalness: 0.0,
      })
    );
    outerGround.rotation.x = -Math.PI / 2;
    outerGround.position.set(0, -0.02, 12);
    outerGround.receiveShadow = true;
    this.group.add(outerGround);

    // 2. High-res dew-textured ryegrass pitch with bump & roughness maps
    const pitchTex = createPitchTextures(maxAnisotropy);
    const pitch = new THREE.Mesh(
      new THREE.PlaneGeometry(72, 48),
      new THREE.MeshStandardMaterial({
        map: pitchTex.map,
        roughnessMap: pitchTex.roughnessMap,
        bumpMap: pitchTex.bumpMap,
        bumpScale: 0.036,
        roughness: 0.72,
        metalness: 0.05,
      })
    );
    pitch.rotation.x = -Math.PI / 2;
    pitch.position.set(0, 0, 12);
    pitch.receiveShadow = true;
    this.group.add(pitch);

    // 3. Regulation FIFA 3D Goal (7.32m x 2.44m x 2.15m) with painted brushed-aluminum sheen
    const postMat = new THREE.MeshPhysicalMaterial({
      color: 0xf4f7fa,
      roughness: 0.24,
      metalness: 0.22,
      clearcoat: 0.5,
      clearcoatRoughness: 0.22,
    });
    const postRadius = 0.068;

    const leftPost = new THREE.Mesh(
      new THREE.CylinderGeometry(postRadius, postRadius, GOAL_HEIGHT, 20),
      postMat
    );
    leftPost.position.set(-GOAL_HALF_W, GOAL_HEIGHT / 2, 0);
    leftPost.castShadow = true;
    this.group.add(leftPost);

    const rightPost = new THREE.Mesh(
      new THREE.CylinderGeometry(postRadius, postRadius, GOAL_HEIGHT, 20),
      postMat
    );
    rightPost.position.set(GOAL_HALF_W, GOAL_HEIGHT / 2, 0);
    rightPost.castShadow = true;
    this.group.add(rightPost);

    const crossbar = new THREE.Mesh(
      new THREE.CylinderGeometry(postRadius, postRadius, GOAL_WIDTH + postRadius * 1.4, 20),
      postMat
    );
    crossbar.rotation.z = Math.PI / 2;
    crossbar.position.set(0, GOAL_HEIGHT, 0);
    crossbar.castShadow = true;
    this.group.add(crossbar);

    // Smooth corner joints & ground mounting collars
    const elbowGeo = new THREE.SphereGeometry(postRadius * 1.05, 14, 14);
    const lElbow = new THREE.Mesh(elbowGeo, postMat);
    lElbow.position.set(-GOAL_HALF_W, GOAL_HEIGHT, 0);
    const rElbow = new THREE.Mesh(elbowGeo, postMat);
    rElbow.position.set(GOAL_HALF_W, GOAL_HEIGHT, 0);
    this.group.add(lElbow, rElbow);

    const collarGeo = new THREE.CylinderGeometry(postRadius * 1.32, postRadius * 1.38, 0.05, 16);
    const collarMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6, metalness: 0.3 });
    const lCollar = new THREE.Mesh(collarGeo, collarMat);
    lCollar.position.set(-GOAL_HALF_W, 0.025, 0);
    const rCollar = new THREE.Mesh(collarGeo, collarMat);
    rCollar.position.set(GOAL_HALF_W, 0.025, 0);
    this.group.add(lCollar, rCollar);

    // Rear steel stanchion support frame (matches net planes EXACTLY — zero floating gaps or clipping!)
    const rearMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.44,
      metalness: 0.62,
    });
    const addBar = (p1: THREE.Vector3, p2: THREE.Vector3, r = 0.018) => {
      const dist = p1.distanceTo(p2);
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(r, r, dist, 10), rearMat);
      bar.position.copy(p1).add(p2).multiplyScalar(0.5);
      bar.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        p2.clone().sub(p1).normalize()
      );
      this.group.add(bar);
    };
    const netDepth = GOAL_DEPTH * 0.86;
    const blb = new THREE.Vector3(-GOAL_HALF_W, 0.02, -netDepth);
    const brb = new THREE.Vector3(GOAL_HALF_W, 0.02, -netDepth);
    const blt = new THREE.Vector3(-GOAL_HALF_W, GOAL_HEIGHT, -netDepth);
    const brt = new THREE.Vector3(GOAL_HALF_W, GOAL_HEIGHT, -netDepth);
    // Ground side & back base frame
    addBar(new THREE.Vector3(-GOAL_HALF_W, 0.02, 0), blb, 0.022);
    addBar(new THREE.Vector3(GOAL_HALF_W, 0.02, 0), brb, 0.022);
    addBar(blb, brb, 0.026);
    // Clean vertical back corner stanchions (slightly behind net so cords hang gracefully inside)
    addBar(new THREE.Vector3(-GOAL_HALF_W - 0.02, 0.02, -netDepth - 0.06), new THREE.Vector3(-GOAL_HALF_W - 0.02, GOAL_HEIGHT, -netDepth - 0.06), 0.019);
    addBar(new THREE.Vector3(GOAL_HALF_W + 0.02, 0.02, -netDepth - 0.06), new THREE.Vector3(GOAL_HALF_W + 0.02, GOAL_HEIGHT, -netDepth - 0.06), 0.019);
    // Top roof support bars
    addBar(new THREE.Vector3(-GOAL_HALF_W, GOAL_HEIGHT, 0), blt, 0.019);
    addBar(new THREE.Vector3(GOAL_HALF_W, GOAL_HEIGHT, 0), brt, 0.019);
    addBar(blt, brt, 0.022);

    // 4. Clean authentic European square/hex braided white nylon goal net (zero moire X-cage shimmer!)
    const netCanvas = document.createElement('canvas');
    netCanvas.width = 128;
    netCanvas.height = 128;
    const nCtx = netCanvas.getContext('2d')!;
    nCtx.clearRect(0, 0, 128, 128);

    // Crisp clean single-tile square/diamond braided white nylon cord
    nCtx.strokeStyle = 'rgba(248, 250, 252, 0.92)';
    nCtx.lineWidth = 4.2;
    nCtx.lineCap = 'round';
    nCtx.lineJoin = 'round';
    nCtx.beginPath();
    // Classic clean square football net grid (1 tile = 1 crisp mesh cell, zero double-cross clutter)
    nCtx.moveTo(0, 0);
    nCtx.lineTo(128, 0);
    nCtx.moveTo(0, 0);
    nCtx.lineTo(0, 128);
    nCtx.moveTo(128, 0);
    nCtx.lineTo(128, 128);
    nCtx.moveTo(0, 128);
    nCtx.lineTo(128, 128);
    nCtx.stroke();

    // Subtle knot beads at corners
    nCtx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    for (const [kx, ky] of [
      [0, 0],
      [128, 0],
      [0, 128],
      [128, 128],
    ]) {
      nCtx.beginPath();
      nCtx.arc(kx, ky, 3.6, 0, Math.PI * 2);
      nCtx.fill();
    }

    const netTex = new THREE.CanvasTexture(netCanvas);
    netTex.wrapS = THREE.RepeatWrapping;
    netTex.wrapT = THREE.RepeatWrapping;
    netTex.repeat.set(34, 11);
    netTex.anisotropy = maxAnisotropy;

    const netMat = new THREE.MeshBasicMaterial({
      map: netTex,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    // Deformable back net anchored cleanly flush against all 4 rear frame bars
    this.backNetGeo = new THREE.PlaneGeometry(GOAL_WIDTH, GOAL_HEIGHT, 28, 12);
    const backArr = this.backNetGeo.attributes.position.array as Float32Array;
    for (let i = 0; i < backArr.length; i += 3) {
      const bx = backArr[i];
      const by = backArr[i + 1];
      const u = bx / GOAL_HALF_W; // -1..1
      const v = (by + GOAL_HEIGHT / 2) / GOAL_HEIGHT; // 0..1
      const sagBack = (1 - u * u) * Math.sin(v * Math.PI) * 0.14;
      backArr[i + 2] -= sagBack;
    }
    this.backNetGeo.attributes.position.needsUpdate = true;
    this.backNetBasePos = Float32Array.from(backArr);

    const backNet = new THREE.Mesh(this.backNetGeo, netMat);
    backNet.position.set(0, GOAL_HEIGHT / 2, -netDepth);
    this.group.add(backNet);

    // Side nets sized EXACTLY from front post (z=0) to rear stanchion (z=-netDepth)
    const sideNetTex = netTex.clone();
    sideNetTex.needsUpdate = true;
    sideNetTex.repeat.set(9, 11);
    const sideNetMat = new THREE.MeshBasicMaterial({
      map: sideNetTex,
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.leftNetGeo = new THREE.PlaneGeometry(netDepth, GOAL_HEIGHT, 10, 10);
    const lArr = this.leftNetGeo.attributes.position.array as Float32Array;
    for (let i = 0; i < lArr.length; i += 3) {
      const dt = (lArr[i] + netDepth / 2) / netDepth;
      const vt = (lArr[i + 1] + GOAL_HEIGHT / 2) / GOAL_HEIGHT;
      lArr[i + 2] += Math.sin(dt * Math.PI) * Math.sin(vt * Math.PI) * 0.04;
    }
    this.leftNetGeo.attributes.position.needsUpdate = true;
    this.leftNetBasePos = Float32Array.from(lArr);
    const lNet = new THREE.Mesh(this.leftNetGeo, sideNetMat);
    lNet.rotation.y = Math.PI / 2;
    lNet.position.set(-GOAL_HALF_W, GOAL_HEIGHT / 2, -netDepth / 2);

    this.rightNetGeo = new THREE.PlaneGeometry(netDepth, GOAL_HEIGHT, 10, 10);
    const rArr = this.rightNetGeo.attributes.position.array as Float32Array;
    for (let i = 0; i < rArr.length; i += 3) {
      const dt = (rArr[i] + netDepth / 2) / netDepth;
      const vt = (rArr[i + 1] + GOAL_HEIGHT / 2) / GOAL_HEIGHT;
      rArr[i + 2] -= Math.sin(dt * Math.PI) * Math.sin(vt * Math.PI) * 0.04;
    }
    this.rightNetGeo.attributes.position.needsUpdate = true;
    this.rightNetBasePos = Float32Array.from(rArr);
    const rNet = new THREE.Mesh(this.rightNetGeo, sideNetMat);
    rNet.rotation.y = Math.PI / 2;
    rNet.position.set(GOAL_HALF_W, GOAL_HEIGHT / 2, -netDepth / 2);
    this.group.add(lNet, rNet);

    // Roof net sized EXACTLY from crossbar (z=0) to rear top bar (z=-netDepth)
    const roofNetTex = netTex.clone();
    roofNetTex.needsUpdate = true;
    roofNetTex.repeat.set(34, 9);
    this.roofNetGeo = new THREE.PlaneGeometry(GOAL_WIDTH, netDepth, 24, 8);
    const roofArr = this.roofNetGeo.attributes.position.array as Float32Array;
    for (let i = 0; i < roofArr.length; i += 3) {
      const rx = roofArr[i] / GOAL_HALF_W;
      const ry = (roofArr[i + 1] + netDepth / 2) / netDepth;
      roofArr[i + 2] += (1 - rx * rx) * Math.sin(ry * Math.PI) * 0.06;
    }
    this.roofNetGeo.attributes.position.needsUpdate = true;
    this.roofNetBasePos = Float32Array.from(roofArr);
    const roofNet = new THREE.Mesh(
      this.roofNetGeo,
      new THREE.MeshBasicMaterial({
        map: roofNetTex,
        transparent: true,
        opacity: 0.5,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    roofNet.rotation.x = Math.PI / 2;
    roofNet.position.set(0, GOAL_HEIGHT, -netDepth / 2);
    this.group.add(roofNet);

    // 5. Sleek brushed-gold hairline corner bonus rings ("O‘rgimchak uyi")
    const ringGeo = new THREE.TorusGeometry(0.36, 0.017, 10, 44);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xeab308,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    const lRing = new THREE.Mesh(ringGeo, ringMat);
    lRing.position.set(-GOAL_HALF_W + 0.66, GOAL_HEIGHT - 0.52, 0.04);
    const rRing = new THREE.Mesh(ringGeo, ringMat);
    rRing.position.set(GOAL_HALF_W - 0.66, GOAL_HEIGHT - 0.52, 0.04);
    this.bonusRings.push(lRing, rRing);
    this.group.add(lRing, rRing);

    // 6. Subtle tactical EA FC-style defend dive zones (hairline frames + faint glass fill)
    const zoneDefs = [
      { x: -2.4, y: 1.72, w: 2.02, h: 1.02 },
      { x: -2.4, y: 0.62, w: 2.02, h: 1.02 },
      { x: 0, y: 1.18, w: 2.12, h: 2.08 },
      { x: 2.4, y: 1.72, w: 2.02, h: 1.02 },
      { x: 2.4, y: 0.62, w: 2.02, h: 1.02 },
    ];
    for (const zd of zoneDefs) {
      const g = new THREE.Group();
      const fillGeo = new THREE.PlaneGeometry(zd.w, zd.h);
      const fillMesh = new THREE.Mesh(
        fillGeo,
        new THREE.MeshBasicMaterial({
          color: 0xe2e8f0,
          transparent: true,
          opacity: 0.05,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      const edgeLine = new THREE.LineSegments(
        new THREE.EdgesGeometry(fillGeo),
        new THREE.LineBasicMaterial({
          color: 0xf8fafc,
          transparent: true,
          opacity: 0.24,
        })
      );
      g.add(fillMesh, edgeLine);
      g.position.set(zd.x, zd.y, 0.05);
      g.visible = false;
      this.defendGroups.push(g);
      this.defendFills.push(fillMesh);
      this.defendEdges.push(edgeLine);
      this.group.add(g);
    }

    // 7. Sleek dark-broadcast LED Perimeter Advertising Boards behind goal line
    this.ledTex = createLedBoardTexture('SHOHRUH', 'RAQIB', maxAnisotropy);
    this.ledBoardMat = new THREE.MeshBasicMaterial({ map: this.ledTex });
    const ledWall = new THREE.Mesh(new THREE.BoxGeometry(76, 1.02, 0.26), this.ledBoardMat);
    ledWall.position.set(0, 0.51, -6.2);
    this.group.add(ledWall);

    const sideLedGeo = new THREE.BoxGeometry(0.26, 1.02, 44);
    const lLed = new THREE.Mesh(sideLedGeo, this.ledBoardMat);
    lLed.position.set(-28, 0.51, 15);
    const rLed = new THREE.Mesh(sideLedGeo, this.ledBoardMat);
    rLed.position.set(28, 0.51, 15);
    this.group.add(lLed, rLed);

    // Subtle concrete apron walkway between pitch & LED board
    const apronMat = new THREE.MeshStandardMaterial({ color: 0x16221b, roughness: 0.9, metalness: 0.05 });
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(76, 6.2), apronMat);
    apron.rotation.x = -Math.PI / 2;
    apron.position.set(0, -0.008, -3.1);
    this.group.add(apron);

    // 8. Photorealistic European Night Stadium Cyclorama (real packed stands & floodlights!)
    const standFallbackMat = new THREE.MeshBasicMaterial({
      color: 0x101820,
      side: THREE.BackSide,
      fog: true,
    });
    const cyclorama = new THREE.Mesh(
      new THREE.CylinderGeometry(45, 45, 25, 64, 1, true, Math.PI * 0.5, Math.PI),
      standFallbackMat
    );
    cyclorama.position.set(0, 13.0, 10);
    this.group.add(cyclorama);

    // Load real stadium night photo and crop vertically to show stands + floodlights + night sky
    const loader = new THREE.TextureLoader();
    loader.load(
      '/src/assets/images/stadium_night_backdrop_1798315627565.jpg',
      (tex) => {
        if (this.disposed) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = maxAnisotropy;
        // Crop off bottom pitch area (v: 0..0.415) so packed crowd starts directly above LED boards
        tex.offset.set(0, 0.418);
        tex.repeat.set(1, 0.582);
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.needsUpdate = true;
        this.stadiumPhotoTex = tex;
        standFallbackMat.map = tex;
        standFallbackMat.color.setHex(0xedf2f7);
        standFallbackMat.needsUpdate = true;
      },
      undefined,
      () => {
        // Keep clean dark night fallback if texture fails to load
      }
    );

    // Dark side enclosing wings so sweeping celebration cameras never reveal empty space
    const wingMat = new THREE.MeshStandardMaterial({
      color: 0x0a131b,
      roughness: 0.9,
      side: THREE.DoubleSide,
    });
    const lWing = new THREE.Mesh(new THREE.PlaneGeometry(46, 22), wingMat);
    lWing.rotation.y = Math.PI / 2;
    lWing.position.set(-44, 11, 20);
    const rWing = new THREE.Mesh(new THREE.PlaneGeometry(46, 22), wingMat);
    rWing.rotation.y = -Math.PI / 2;
    rWing.position.set(44, 11, 20);
    this.group.add(lWing, rWing);

    // 9. Soft additive floodlight glow sprites aligned across upper stadium roofline
    const glowTex = createGlowSpriteTexture();
    const glowMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xfff5de,
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const roofGlowPositions: [number, number, number, number][] = [
      [-26, 22.8, -22, 11],
      [-15, 20.6, -31, 7],
      [-5, 19.6, -34, 6],
      [5, 19.6, -34, 6],
      [15, 20.6, -31, 7],
      [26, 22.8, -22, 11],
    ];
    for (const [gx, gy, gz, size] of roofGlowPositions) {
      const sprite = new THREE.Sprite(glowMat);
      sprite.position.set(gx, gy, gz);
      sprite.scale.set(size, size * 0.65, 1);
      this.group.add(sprite);
    }

    // 10. Gossamer volumetric floodlight shafts ("god rays") sweeping across night mist
    const beamCanvas = document.createElement('canvas');
    beamCanvas.width = 128;
    beamCanvas.height = 256;
    const bCtx = beamCanvas.getContext('2d')!;
    const vGrad = bCtx.createLinearGradient(0, 0, 0, 256);
    vGrad.addColorStop(0, 'rgba(255, 245, 220, 0.24)');
    vGrad.addColorStop(0.42, 'rgba(218, 236, 255, 0.09)');
    vGrad.addColorStop(1, 'rgba(218, 236, 255, 0)');
    bCtx.fillStyle = vGrad;
    bCtx.fillRect(0, 0, 128, 256);
    bCtx.globalCompositeOperation = 'destination-in';
    const hGrad = bCtx.createLinearGradient(0, 0, 128, 0);
    hGrad.addColorStop(0, 'rgba(0,0,0,0)');
    hGrad.addColorStop(0.5, 'rgba(0,0,0,1)');
    hGrad.addColorStop(1, 'rgba(0,0,0,0)');
    bCtx.fillStyle = hGrad;
    bCtx.fillRect(0, 0, 128, 256);
    const beamTex = new THREE.CanvasTexture(beamCanvas);
    beamTex.colorSpace = THREE.SRGBColorSpace;
    const beamMat = new THREE.MeshBasicMaterial({
      map: beamTex,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const beamConfigs: [number, number, number, number, number][] = [
      [-18, 12.2, -16, 13, 28],
      [-7.5, 11.4, -22, 11, 26],
      [7.5, 11.4, -22, 11, 26],
      [18, 12.2, -16, 13, 28],
    ];
    for (const [bx, by, bz, bw, bh] of beamConfigs) {
      const beam = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), beamMat);
      beam.position.set(bx, by, bz);
      beam.lookAt(bx * 0.22, 0.5, 6);
      beam.rotateX(-0.08);
      this.group.add(beam);
    }

    // 11. Twinkling crowd camera flashes nestled across packed stands (surge on goal!)
    const flashMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xf8fbff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    for (let i = 0; i < 42; i++) {
      const angle = Math.PI * 0.62 + (Math.random() * Math.PI * 0.76);
      const radius = 43.2;
      const fx = Math.sin(angle) * radius;
      const fz = 10 + Math.cos(angle) * radius;
      const fy = 2.6 + Math.random() * 11.5;
      const sp = new THREE.Sprite(flashMat.clone());
      sp.position.set(fx, fy, fz);
      const sz = 0.65 + Math.random() * 0.75;
      sp.scale.set(sz, sz, 1);
      this.group.add(sp);
      this.flashSprites.push({
        sprite: sp,
        phase: Math.random() * Math.PI * 2,
        speed: 4.5 + Math.random() * 6.5,
        threshold: 0.94 + Math.random() * 0.055,
      });
    }

    // 12. Composite pitch-side TV broadcast tripod cameras & subtle waving corner flags
    const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55, metalness: 0.65 });
    const lensMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.18, metalness: 0.85 });
    const tallyMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const buildBroadcastCam = (x: number, z: number) => {
      const camGroup = new THREE.Group();
      for (const legA of [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 1.05, 6), darkMetalMat);
        leg.position.set(Math.sin(legA) * 0.19, 0.48, Math.cos(legA) * 0.19);
        leg.rotation.z = -Math.sin(legA) * 0.34;
        leg.rotation.x = Math.cos(legA) * 0.34;
        camGroup.add(leg);
      }
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.24, 0.52), darkMetalMat);
      body.position.set(0, 1.06, 0);
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.088, 0.28, 12), lensMat);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(0, 1.06, 0.36);
      const tally = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.03), tallyMat);
      tally.position.set(0.09, 1.2, 0.22);
      camGroup.add(body, lens, tally);
      camGroup.position.set(x, 0, z);
      camGroup.lookAt(0, 0.8, 2);
      this.group.add(camGroup);
    };
    buildBroadcastCam(-7.8, -3.5);
    buildBroadcastCam(7.8, -3.5);
    buildBroadcastCam(-12.2, -2.6);
    buildBroadcastCam(12.2, -2.6);

    const poleMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
    const flagMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.72, side: THREE.DoubleSide });
    for (const fx of [-22, 22]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 1.5, 8), poleMat);
      pole.position.set(fx, 0.75, 0.05);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.28, 4, 2), flagMat);
      flag.position.set(fx + (fx < 0 ? 0.21 : -0.21), 1.35, 0.05);
      this.group.add(pole, flag);
      this.cornerFlags.push(flag);
    }
  }

  public updateLedNames(leftName: string, rightName: string): void {
    const key = `${leftName}_${rightName}`;
    if (key === this.lastLedKey) return;
    this.lastLedKey = key;
    this.ledTex?.dispose();
    this.ledTex = createLedBoardTexture(leftName, rightName, this.maxAnisotropy);
    this.ledBoardMat.map = this.ledTex;
    this.ledBoardMat.needsUpdate = true;
  }

  public setBonusVisible(visible: boolean, pulse = 0): void {
    for (const r of this.bonusRings) {
      r.visible = visible;
      const mat = r.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.28 + pulse * 0.22;
    }
  }

  public setDefendZonesVisible(visible: boolean, hoveredIndex: number | null): void {
    this.defendGroups.forEach((g, i) => {
      g.visible = visible;
      const fillMat = this.defendFills[i].material as THREE.MeshBasicMaterial;
      const edgeMat = this.defendEdges[i].material as THREE.LineBasicMaterial;
      if (hoveredIndex === i) {
        fillMat.color.setHex(0x10b981);
        fillMat.opacity = 0.18;
        edgeMat.color.setHex(0x6ee7b7);
        edgeMat.opacity = 0.85;
      } else {
        fillMat.color.setHex(0xe2e8f0);
        fillMat.opacity = 0.04;
        edgeMat.color.setHex(0xf8fafc);
        edgeMat.opacity = 0.22;
      }
    });
  }

  public triggerNetImpact(worldX: number, worldY: number, strength = 0.9): void {
    const u = Math.max(0.04, Math.min(0.96, (worldX + GOAL_HALF_W) / GOAL_WIDTH));
    const v = Math.max(0.04, Math.min(0.96, worldY / GOAL_HEIGHT));
    this.netRipples.push({ u, v, strength, age: 0 });
  }

  public triggerGoalFlash(): void {
    this.goalFlashBoost = 1.0;
  }

  public update(dt: number): void {
    this.ambientTime += dt;
    if (this.goalFlashBoost > 0) {
      this.goalFlashBoost = Math.max(0, this.goalFlashBoost - dt * 0.36);
    }

    // Subtle animated camera flashes in the dark packed stadium stands
    const boost = this.goalFlashBoost;
    for (let i = 0; i < this.flashSprites.length; i++) {
      const f = this.flashSprites[i];
      const w = 0.5 + 0.5 * Math.sin(this.ambientTime * f.speed + f.phase);
      const thresh = f.threshold - boost * 0.38;
      const mat = f.sprite.material as THREE.SpriteMaterial;
      mat.opacity = w > thresh ? ((w - thresh) / Math.max(0.04, 1 - thresh)) * (0.48 + boost * 0.52) : 0;
    }

    // Gentle breeze flutter on corner flags
    for (let i = 0; i < this.cornerFlags.length; i++) {
      this.cornerFlags[i].rotation.y = Math.sin(this.ambientTime * 3.8 + i * 1.4) * 0.16;
    }

    if (this.netRipples.length === 0) {
      return;
    }

    for (let i = this.netRipples.length - 1; i >= 0; i--) {
      this.netRipples[i].age += dt;
      if (this.netRipples[i].age > 1.55) {
        this.netRipples.splice(i, 1);
      }
    }

    const settle = this.netRipples.length === 0;

    // 1. Back net gentle realistic nylon pocket & soft ripple
    const backAttr = this.backNetGeo.attributes.position as THREE.BufferAttribute;
    const backArr = backAttr.array as Float32Array;
    const backBase = this.backNetBasePos;
    for (let i = 0; i < backAttr.count; i++) {
      const ix = i * 3;
      const bx = backBase[ix];
      const by = backBase[ix + 1];
      const bz = backBase[ix + 2];
      if (settle) {
        backArr[ix] = bx;
        backArr[ix + 1] = by;
        backArr[ix + 2] = bz;
        continue;
      }
      const u = (bx + GOAL_HALF_W) / GOAL_WIDTH;
      const v = (by + GOAL_HEIGHT / 2) / GOAL_HEIGHT;
      const edgeAnchor = Math.sin(Math.min(1, Math.max(0, u)) * Math.PI) * Math.sin(Math.min(1, Math.max(0, v)) * Math.PI);

      let pushZ = 0;
      for (const r of this.netRipples) {
        const dist = Math.hypot(u - r.u, v - r.v);
        const falloff = Math.exp(-dist * dist * 8.2);
        // Satisfying soft ~0.34m nylon pocket that clearly catches & cushions the ball
        const surgeEnv = Math.min(1, r.age / 0.1) * Math.exp(-r.age * 2.05);
        const bulge = surgeEnv * 0.34 * falloff;
        const localWave = Math.sin(r.age * 13.5 - dist * 8.0) * Math.exp(-r.age * 2.45) * 0.11 * falloff;
        const globalShake = Math.sin(r.age * 10.5 - dist * 4.8) * Math.exp(-r.age * 2.35) * 0.044 * edgeAnchor;
        pushZ -= (bulge + localWave + globalShake) * r.strength;
      }
      backArr[ix] = bx;
      backArr[ix + 1] = by;
      backArr[ix + 2] = bz + pushZ;
    }
    backAttr.needsUpdate = true;

    const netDepth = GOAL_DEPTH * 0.86;

    // 2. Left & Right side nets subtle soft sway
    const animateSideNet = (
      geo: THREE.PlaneGeometry,
      base: Float32Array,
      sideSign: -1 | 1
    ) => {
      const attr = geo.attributes.position as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < attr.count; i++) {
        const ix = i * 3;
        const lx = base[ix];
        const ly = base[ix + 1];
        const lz = base[ix + 2];
        if (settle) {
          arr[ix] = lx;
          arr[ix + 1] = ly;
          arr[ix + 2] = lz;
          continue;
        }
        const depthT = (lx + netDepth / 2) / netDepth;
        const anchor = Math.sin(Math.min(1, Math.max(0, depthT)) * Math.PI);
        let sway = 0;
        for (const r of this.netRipples) {
          const proximity = sideSign < 0 ? Math.max(0.2, 1 - r.u * 0.95) : Math.max(0.2, r.u * 0.95 + 0.05);
          const wave = Math.sin(r.age * 12.5 - depthT * 5) * Math.exp(-r.age * 2.4);
          const pop = Math.min(1, r.age / 0.1) * Math.exp(-r.age * 2.25) * 0.052;
          sway += (pop + wave * 0.058) * r.strength * proximity * anchor;
        }
        arr[ix] = lx;
        arr[ix + 1] = ly;
        arr[ix + 2] = lz + sway * sideSign;
      }
      attr.needsUpdate = true;
    };
    animateSideNet(this.leftNetGeo, this.leftNetBasePos, -1);
    animateSideNet(this.rightNetGeo, this.rightNetBasePos, 1);

    // 3. Roof net subtle damped lift & settle
    const roofAttr = this.roofNetGeo.attributes.position as THREE.BufferAttribute;
    const roofArr = roofAttr.array as Float32Array;
    const roofBase = this.roofNetBasePos;
    for (let i = 0; i < roofAttr.count; i++) {
      const ix = i * 3;
      const rx = roofBase[ix];
      const ry = roofBase[ix + 1];
      const rz = roofBase[ix + 2];
      if (settle) {
        roofArr[ix] = rx;
        roofArr[ix + 1] = ry;
        roofArr[ix + 2] = rz;
        continue;
      }
      const u = (rx + GOAL_HALF_W) / GOAL_WIDTH;
      const d = (ry + netDepth / 2) / netDepth;
      const anchor = Math.sin(Math.min(1, Math.max(0, u)) * Math.PI) * Math.sin(Math.min(1, Math.max(0, d)) * Math.PI);
      let bounce = 0;
      for (const r of this.netRipples) {
        const highFactor = 0.25 + r.v * 0.72;
        const dist = Math.abs(u - r.u);
        const wave = Math.sin(r.age * 13.5 - dist * 5.2 - d * 3.8) * Math.exp(-r.age * 2.35);
        bounce += wave * 0.072 * r.strength * highFactor * anchor;
      }
      roofArr[ix] = rx;
      roofArr[ix + 1] = ry;
      roofArr[ix + 2] = rz + bounce;
    }
    roofAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.disposed = true;
    this.ledTex?.dispose();
    this.stadiumPhotoTex?.dispose();
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      } else if (obj instanceof THREE.Sprite) {
        obj.material.map?.dispose();
        obj.material.dispose();
      }
    });
  }
}
