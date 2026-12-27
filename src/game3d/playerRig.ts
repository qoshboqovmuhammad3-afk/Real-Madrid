import * as THREE from 'three';
import { getKitColor, type PlayerProfile } from '../../shared/multiplayer';
import {
  createFaceTexture,
  createJerseyTexture,
  createNameTagTexture,
  createRadialShadowTexture,
} from './textures';

export type PlayerAnimState =
  | 'idle'
  | 'runup'
  | 'runup_stutter'
  | 'kick'
  | 'kick_panenka'
  | 'celebrate_slide'
  | 'celebrate_jump'
  | 'disappointed'
  | 'keeper_idle'
  | 'keeper_dive'
  | 'keeper_celebrate'
  | 'keeper_sad';

interface LoftRing {
  y: number;
  rx: number;
  rz: number;
  oz?: number; // front/back offset (-Z = front, +Z = back)
  sq?: number; // superellipse sharpness (2 = ellipse, 2.8 = athletic squared shoulders/back)
  backFlat?: number; // flattens +Z spine/back surface for realistic jersey back & number
}

function createSculptedLoft(rings: LoftRing[], radialSegs = 28, uOffset = 0): THREE.BufferGeometry {
  const rows = rings.length;
  const cols = radialSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < rows; r++) {
    const ring = rings[r];
    const sq = ring.sq ?? 2.0;
    const oz = ring.oz ?? 0;
    const backFlat = ring.backFlat ?? 0;
    const v = r / Math.max(1, rows - 1);

    for (let c = 0; c < cols; c++) {
      const uRaw = c / radialSegs;
      const theta = (uRaw + uOffset) * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      // Superellipse shaping gives crisp athletic shoulders/lats/shins instead of round tubes!
      const p = 2 / sq;
      let x = Math.sign(sinT) * Math.pow(Math.abs(sinT), p) * ring.rx;
      let z = Math.sign(cosT) * Math.pow(Math.abs(cosT), p) * ring.rz;

      // Subtle back flattening (+Z) and faint centerline spine furrow
      if (backFlat > 0 && z > 0) {
        const backWeight = Math.min(1, z / Math.max(0.001, ring.rz));
        z *= 1 - backFlat * 0.24 * backWeight;
        const spineDip = Math.exp(-Math.pow(x / Math.max(0.03, ring.rx * 0.22), 2)) * 0.011 * backWeight;
        z -= spineDip;
      }

      z += oz;
      positions.push(x, ring.y, z);
      uvs.push(uRaw, v);
    }
  }

  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < radialSegs; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = (r + 1) * cols + c;
      const e = d + 1;
      indices.push(a, b, d);
      indices.push(b, e, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Anatomically sculpted cranium with flat temples, angular jawline, tapered chin,
 * subtle brow ridge, and flat back-of-skull contour (face oriented toward -Z!).
 */
function createSculptedHeadGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.118, 30, 24);
  geo.rotateY(Math.PI / 2); // Align face texture u=0.5 toward -Z
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const ny = y / 0.118; // -1 chin .. +1 crown
    const isFront = z < 0;

    // Slight vertical athletic elongation
    y *= 1.12;
    // Flat temples & leaner cheekbones (eliminates round bobblehead!)
    x *= 0.85;
    if (ny > -0.15 && ny < 0.55) {
      x *= 0.94 + Math.max(0, Math.abs(z) / 0.12) * 0.04;
    }
    // Angular tapered jawline & chin forward projection
    if (ny < -0.12) {
      const jawT = Math.min(1, (-ny - 0.12) / 0.88);
      x *= 1 - jawT * 0.24;
      if (isFront) {
        z *= 1 + (1 - Math.abs(x) / 0.09) * jawT * 0.16;
      } else {
        // Trim back of jaw sharply so nape of neck meets skull cleanly!
        z *= 1 - jawT * 0.34;
      }
    }
    // Subtle flat back of head (occiput)
    if (!isFront && ny > -0.1 && ny < 0.45) {
      z *= 0.96;
    }
    // Slight athletic brow ridge above eyes
    if (isFront && ny > 0.12 && ny < 0.32 && Math.abs(x) < 0.068) {
      z -= 0.008 * Math.sin(((ny - 0.12) / 0.2) * Math.PI);
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createSculptedCleatGeo(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.042, -0.108);
  shape.quadraticCurveTo(-0.05, 0.015, -0.04, 0.098);
  shape.quadraticCurveTo(0, 0.152, 0.04, 0.098);
  shape.quadraticCurveTo(0.05, 0.015, 0.042, -0.108);
  shape.quadraticCurveTo(0, -0.124, -0.042, -0.108);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.054,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.006,
    bevelSegments: 3,
  });
  geo.rotateX(Math.PI / 2);
  geo.rotateY(Math.PI);
  return geo;
}

export class PlayerRig {
  public readonly root = new THREE.Group();
  private readonly hips = new THREE.Group();
  private readonly spine = new THREE.Group();
  private readonly headGroup = new THREE.Group();

  private readonly leftShoulder = new THREE.Group();
  private readonly leftElbow = new THREE.Group();
  private readonly rightShoulder = new THREE.Group();
  private readonly rightElbow = new THREE.Group();

  private readonly leftHip = new THREE.Group();
  private readonly leftKnee = new THREE.Group();
  private readonly rightHip = new THREE.Group();
  private readonly rightKnee = new THREE.Group();

  private readonly contactShadow: THREE.Mesh;
  private readonly nameSprite: THREE.Sprite;

  private readonly jerseyMat: THREE.MeshPhysicalMaterial;
  private readonly shortsMat: THREE.MeshPhysicalMaterial;
  private readonly sleeveMat: THREE.MeshPhysicalMaterial;
  private readonly sockMat: THREE.MeshPhysicalMaterial;
  private readonly skinMat: THREE.MeshPhysicalMaterial;
  private readonly faceMat: THREE.MeshPhysicalMaterial;
  private readonly hairMat: THREE.MeshStandardMaterial;
  private readonly gloveMat: THREE.MeshPhysicalMaterial;
  private readonly cleatMat: THREE.MeshPhysicalMaterial;

  private readonly isKeeper: boolean;
  private readonly maxAnisotropy: number;
  private currentTextureKey = '';
  private jerseyTex: THREE.CanvasTexture | null = null;
  private faceTex: THREE.CanvasTexture | null = null;
  private tagTex: THREE.CanvasTexture | null = null;

  constructor(isKeeper: boolean, maxAnisotropy: number) {
    this.isKeeper = isKeeper;
    this.maxAnisotropy = maxAnisotropy;

    const skinHex = isKeeper ? '#d8a27c' : '#c99068';
    const hairHex = isKeeper ? '#2b1e16' : '#181310';

    this.jerseyMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.76,
      metalness: 0.01,
      sheen: 0.42,
      sheenRoughness: 0.62,
      sheenColor: new THREE.Color(0xffffff),
    });
    this.shortsMat = new THREE.MeshPhysicalMaterial({
      color: 0x111827,
      roughness: 0.8,
      metalness: 0.01,
      sheen: 0.25,
      sheenRoughness: 0.7,
    });
    this.sleeveMat = new THREE.MeshPhysicalMaterial({
      color: 0x059669,
      roughness: 0.76,
      metalness: 0.01,
      sheen: 0.36,
      sheenRoughness: 0.64,
    });
    this.sockMat = new THREE.MeshPhysicalMaterial({
      color: 0xf1f5f9,
      roughness: 0.86,
      metalness: 0.0,
      sheen: 0.2,
      sheenRoughness: 0.78,
    });
    this.skinMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(skinHex),
      roughness: 0.52,
      metalness: 0.01,
      sheen: 0.2,
      sheenRoughness: 0.58,
      sheenColor: new THREE.Color(0xffd2b8),
    });
    this.faceTex = createFaceTexture(skinHex, hairHex, isKeeper);
    this.faceMat = new THREE.MeshPhysicalMaterial({
      map: this.faceTex,
      roughness: 0.5,
      metalness: 0.01,
      sheen: 0.16,
      sheenRoughness: 0.58,
      sheenColor: new THREE.Color(0xffd2b8),
    });
    this.hairMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(hairHex),
      roughness: 0.86,
      metalness: 0.04,
    });
    this.gloveMat = new THREE.MeshPhysicalMaterial({
      color: 0xf1f5f9,
      roughness: 0.42,
      metalness: 0.04,
      clearcoat: 0.18,
    });
    this.cleatMat = new THREE.MeshPhysicalMaterial({
      color: isKeeper ? 0x111827 : 0x1e293b,
      roughness: 0.26,
      metalness: 0.28,
      clearcoat: 0.5,
      clearcoatRoughness: 0.22,
    });

    // Ground contact shadow
    this.contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.42, 1.42),
      new THREE.MeshBasicMaterial({
        map: createRadialShadowTexture(),
        transparent: true,
        depthWrite: false,
        opacity: 0.62,
      })
    );
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.position.y = 0.018;
    this.root.add(this.contactShadow);

    this.hips.position.y = 0.96;
    this.root.add(this.hips);

    // Sculpted athletic pelvis & tailored waist/glutes (superellipse instead of round tube!)
    const pelvisGeo = createSculptedLoft(
      [
        { y: -0.14, rx: 0.162, rz: 0.106, oz: 0.016, sq: 2.55 },
        { y: -0.06, rx: 0.178, rz: 0.118, oz: 0.022, sq: 2.65, backFlat: 0.4 },
        { y: 0.03, rx: 0.182, rz: 0.116, oz: 0.012, sq: 2.75, backFlat: 0.5 },
        { y: 0.11, rx: 0.166, rz: 0.104, oz: 0.0, sq: 2.6, backFlat: 0.5 },
        { y: 0.145, rx: 0.156, rz: 0.098, oz: 0.0, sq: 2.5, backFlat: 0.5 },
      ],
      24
    );
    const pelvis = new THREE.Mesh(pelvisGeo, this.shortsMat);
    pelvis.castShadow = true;
    pelvis.receiveShadow = true;
    this.hips.add(pelvis);

    this.spine.position.y = 0.08;
    this.hips.add(this.spine);

    // Sculpted V-taper athletic torso with flat upper back & broad squared shoulders!
    // uOffset = 0.5 places jersey texture center (u=0.5: player name + number) on the flat +Z back facing camera!
    const torsoGeo = createSculptedLoft(
      [
        { y: -0.02, rx: 0.152, rz: 0.098, sq: 2.4, backFlat: 0.55 },
        { y: 0.09, rx: 0.16, rz: 0.102, sq: 2.5, backFlat: 0.65 },
        { y: 0.21, rx: 0.184, rz: 0.112, oz: -0.008, sq: 2.65, backFlat: 0.72 },
        { y: 0.34, rx: 0.218, rz: 0.122, oz: -0.012, sq: 2.85, backFlat: 0.85 },
        { y: 0.455, rx: 0.246, rz: 0.12, oz: -0.006, sq: 3.1, backFlat: 0.9 },
        { y: 0.525, rx: 0.205, rz: 0.102, oz: 0.004, sq: 2.9, backFlat: 0.6 },
        { y: 0.562, rx: 0.12, rz: 0.078, oz: 0.006, sq: 2.2 },
        { y: 0.585, rx: 0.072, rz: 0.066, oz: 0.004, sq: 2.1 },
      ],
      32,
      0.5
    );
    const torso = new THREE.Mesh(torsoGeo, this.jerseyMat);
    torso.castShadow = true;
    torso.receiveShadow = true;
    this.spine.add(torso);

    // Subtle fitted crew-neck collar ring
    const collarGeo = new THREE.CylinderGeometry(0.076, 0.112, 0.042, 22);
    const collar = new THREE.Mesh(collarGeo, this.sleeveMat);
    collar.position.set(0, 0.564, 0.002);
    collar.scale.set(1.12, 1, 0.88);
    this.spine.add(collar);

    // Sculpted athletic head & taper-fade hairstyle
    this.headGroup.position.y = 0.568;
    this.spine.add(this.headGroup);

    const neck = new THREE.Mesh(
      createSculptedLoft(
        [
          { y: -0.025, rx: 0.074, rz: 0.068, sq: 2.2 },
          { y: 0.045, rx: 0.056, rz: 0.058, sq: 2.1 },
          { y: 0.128, rx: 0.056, rz: 0.058, oz: -0.004, sq: 2.0 },
        ],
        18
      ),
      this.skinMat
    );
    neck.castShadow = true;
    this.headGroup.add(neck);

    const cranium = new THREE.Mesh(createSculptedHeadGeo(), this.faceMat);
    cranium.position.set(0, 0.208, -0.008);
    cranium.castShadow = true;
    this.headGroup.add(cranium);

    // Refined nose bridge (sleek tapered wedge, zero round knob!)
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.021, 0.046, 0.028), this.skinMat);
    nose.position.set(0, 0.194, -0.118);
    nose.rotation.x = 0.28;
    this.headGroup.add(nose);

    // Subtle close-set ears
    const earGeo = new THREE.BoxGeometry(0.014, 0.042, 0.024);
    const lEar = new THREE.Mesh(earGeo, this.skinMat);
    lEar.position.set(-0.098, 0.202, 0.002);
    lEar.rotation.y = 0.2;
    const rEar = new THREE.Mesh(earGeo, this.skinMat);
    rEar.position.set(0.098, 0.202, 0.002);
    rEar.rotation.y = -0.2;
    this.headGroup.add(lEar, rEar);

    // Sculpted modern athletic hair crown (textured tapered volume, zero helmet sphere!)
    const hairTopGeo = createSculptedLoft(
      [
        { y: 0.246, rx: 0.094, rz: 0.106, oz: -0.002, sq: 2.4 },
        { y: 0.292, rx: 0.088, rz: 0.104, oz: -0.008, sq: 2.6 },
        { y: 0.332, rx: 0.068, rz: 0.082, oz: -0.012, sq: 2.4 },
        { y: 0.348, rx: 0.032, rz: 0.04, oz: -0.018, sq: 2.1 },
      ],
      20
    );
    const hairTop = new THREE.Mesh(hairTopGeo, this.hairMat);
    hairTop.castShadow = true;
    this.headGroup.add(hairTop);

    // Sleek sculpted front hair sweep
    const quiff = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.032, 0.055), this.hairMat);
    quiff.position.set(0, 0.326, -0.072);
    quiff.rotation.set(-0.24, 0.06, 0.02);
    this.headGroup.add(quiff);

    // Athletic Tapered Shoulders, Muscular Arms & Real Hand/Glove Silhouettes (NO big round joint balls!)
    const upperArmGeo = createSculptedLoft(
      [
        { y: -0.285, rx: 0.046, rz: 0.045, sq: 2.2 },
        { y: -0.175, rx: 0.053, rz: 0.056, sq: 2.3 },
        { y: -0.055, rx: 0.062, rz: 0.066, sq: 2.4 },
        { y: 0.025, rx: 0.064, rz: 0.068, sq: 2.45 },
        { y: 0.055, rx: 0.044, rz: 0.048, sq: 2.2 },
      ],
      18
    );
    const forearmGeo = createSculptedLoft(
      [
        { y: -0.262, rx: 0.026, rz: 0.032, sq: 2.3 },
        { y: -0.155, rx: 0.036, rz: 0.041, sq: 2.3 },
        { y: -0.05, rx: 0.046, rz: 0.048, sq: 2.3 },
        { y: 0.015, rx: 0.04, rz: 0.042, sq: 2.2 },
      ],
      16
    );
    const elbowBlendGeo = new THREE.CylinderGeometry(0.041, 0.039, 0.068, 14);

    const buildArm = (side: -1 | 1, shoulderPivot: THREE.Group, elbowPivot: THREE.Group) => {
      shoulderPivot.position.set(side * 0.258, 0.468, -0.004);
      this.spine.add(shoulderPivot);

      const upper = new THREE.Mesh(upperArmGeo, this.sleeveMat);
      upper.position.x = side * -0.012;
      upper.castShadow = true;
      shoulderPivot.add(upper);

      elbowPivot.position.set(side * -0.012, -0.275, 0);
      shoulderPivot.add(elbowPivot);

      const eJoint = new THREE.Mesh(elbowBlendGeo, isKeeper ? this.sleeveMat : this.skinMat);
      eJoint.rotation.z = Math.PI / 2;
      elbowPivot.add(eJoint);

      const forearm = new THREE.Mesh(forearmGeo, isKeeper ? this.sleeveMat : this.skinMat);
      forearm.castShadow = true;
      elbowPivot.add(forearm);

      if (isKeeper) {
        // Sculpted flat-palm pro keeper glove
        const glovePalm = new THREE.Mesh(
          new THREE.BoxGeometry(0.072, 0.148, 0.038),
          this.gloveMat
        );
        glovePalm.position.set(0, -0.305, -0.006);
        glovePalm.castShadow = true;
        elbowPivot.add(glovePalm);

        const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.064, 0.024), this.gloveMat);
        thumb.position.set(side * -0.042, -0.276, -0.01);
        thumb.rotation.z = side * 0.42;
        elbowPivot.add(thumb);

        const strap = new THREE.Mesh(
          new THREE.CylinderGeometry(0.038, 0.038, 0.036, 14),
          new THREE.MeshStandardMaterial({ color: 0x059669, roughness: 0.56 })
        );
        strap.position.y = -0.24;
        elbowPivot.add(strap);
      } else {
        // Sculpted slim athletic hand & thumb block
        const palm = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.095, 0.064), this.skinMat);
        palm.position.set(0, -0.295, -0.004);
        palm.castShadow = true;
        elbowPivot.add(palm);

        const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.042, 0.018), this.skinMat);
        thumb.position.set(side * -0.012, -0.272, -0.038);
        thumb.rotation.x = 0.42;
        elbowPivot.add(thumb);
      }
    };
    buildArm(-1, this.leftShoulder, this.leftElbow);
    buildArm(1, this.rightShoulder, this.rightElbow);

    // Sculpted Athletic Legs: Tailored Shorts Hem -> Muscular Quad -> Narrowed Knee -> Defined Calf -> Pro Cleat!
    const shortLegGeo = createSculptedLoft(
      [
        { y: -0.23, rx: 0.092, rz: 0.098, sq: 2.35 },
        { y: -0.1, rx: 0.1, rz: 0.106, oz: 0.006, sq: 2.4 },
        { y: 0.02, rx: 0.098, rz: 0.104, oz: 0.01, sq: 2.45 },
        { y: 0.065, rx: 0.088, rz: 0.092, oz: 0.008, sq: 2.3 },
      ],
      20
    );
    const thighGeo = createSculptedLoft(
      [
        { y: -0.435, rx: 0.052, rz: 0.058, sq: 2.25 }, // slim athletic knee base
        { y: -0.32, rx: 0.065, rz: 0.074, oz: -0.006, sq: 2.3 }, // lower quad sweep
        { y: -0.18, rx: 0.082, rz: 0.092, oz: -0.008, sq: 2.35 }, // muscular quad peak
        { y: -0.06, rx: 0.084, rz: 0.09, sq: 2.35 },
      ],
      20
    );
    const calfSockGeo = createSculptedLoft(
      [
        { y: -0.425, rx: 0.036, rz: 0.044, oz: 0.004, sq: 2.2 }, // slender ankle/Achilles
        { y: -0.29, rx: 0.044, rz: 0.055, oz: 0.008, sq: 2.3 }, // rising calf taper
        { y: -0.16, rx: 0.062, rz: 0.076, oz: 0.016, sq: 2.4 }, // pronounced gastrocnemius calf muscle!
        { y: -0.05, rx: 0.054, rz: 0.06, oz: 0.002, sq: 2.3 },
        { y: -0.01, rx: 0.054, rz: 0.058, sq: 2.2 },
      ],
      20
    );
    const kneeBlendGeo = new THREE.CylinderGeometry(0.052, 0.052, 0.078, 14);
    const cleatGeo = createSculptedCleatGeo();
    const soleTrimMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.36,
      metalness: 0.2,
    });

    const buildLeg = (side: -1 | 1, hipPivot: THREE.Group, kneePivot: THREE.Group) => {
      hipPivot.position.set(side * 0.112, -0.048, 0);
      this.hips.add(hipPivot);

      const sLeg = new THREE.Mesh(shortLegGeo, this.shortsMat);
      sLeg.castShadow = true;
      hipPivot.add(sLeg);

      const thigh = new THREE.Mesh(thighGeo, this.skinMat);
      thigh.castShadow = true;
      hipPivot.add(thigh);

      kneePivot.position.y = -0.425;
      hipPivot.add(kneePivot);

      const kJoint = new THREE.Mesh(kneeBlendGeo, this.skinMat);
      kJoint.rotation.z = Math.PI / 2;
      kJoint.position.set(0, 0.002, -0.008);
      kneePivot.add(kJoint);

      const sock = new THREE.Mesh(calfSockGeo, this.sockMat);
      sock.castShadow = true;
      kneePivot.add(sock);

      const cleat = new THREE.Mesh(cleatGeo, this.cleatMat);
      cleat.position.set(0, -0.42, -0.042);
      cleat.castShadow = true;
      kneePivot.add(cleat);

      // Sleek white sole plate & heel counter accent for pro football boot look
      const soleAccent = new THREE.Mesh(
        new THREE.BoxGeometry(0.068, 0.012, 0.195),
        soleTrimMat
      );
      soleAccent.position.set(0, -0.478, -0.025);
      kneePivot.add(soleAccent);
    };
    buildLeg(-1, this.leftHip, this.leftKnee);
    buildLeg(1, this.rightHip, this.rightKnee);

    // Subtle crisp broadcast name tag above keeper
    const tagMat = new THREE.SpriteMaterial({ transparent: true, depthTest: false });
    this.nameSprite = new THREE.Sprite(tagMat);
    this.nameSprite.scale.set(1.52, 0.36, 1);
    this.nameSprite.position.set(0, 2.15, 0);
    this.nameSprite.renderOrder = 10;
    this.nameSprite.visible = isKeeper;
    this.root.add(this.nameSprite);
  }

  public applyProfile(profile: PlayerProfile): void {
    const key = `${profile.name}_${profile.number}_${profile.kitId}`;
    if (key === this.currentTextureKey) return;
    this.currentTextureKey = key;

    const kit = getKitColor(profile.kitId);

    this.jerseyTex?.dispose();
    this.jerseyTex = createJerseyTexture(profile, this.isKeeper, this.maxAnisotropy);
    this.jerseyMat.map = this.jerseyTex;
    this.jerseyMat.needsUpdate = true;

    this.sleeveMat.color.set(kit.primary);
    this.shortsMat.color.set(kit.shorts);
    this.sockMat.color.set(kit.id === 'white' ? '#1e293b' : '#f1f5f9');
    this.gloveMat.color.set(kit.id === 'white' ? '#111827' : '#f1f5f9');

    this.tagTex?.dispose();
    this.tagTex = createNameTagTexture(
      profile.name,
      profile.number,
      this.isKeeper ? '#38bdf8' : '#10b981'
    );
    (this.nameSprite.material as THREE.SpriteMaterial).map = this.tagTex;
    (this.nameSprite.material as THREE.SpriteMaterial).needsUpdate = true;
  }

  public setNameTagVisible(visible: boolean): void {
    this.nameSprite.visible = visible;
  }

  public resetPose(): void {
    this.hips.position.set(0, 0.96, 0);
    this.hips.rotation.set(0, 0, 0);
    this.spine.rotation.set(0, 0, 0);
    this.headGroup.rotation.set(0, 0, 0);
    this.leftShoulder.rotation.set(0, 0, 0.14);
    this.leftElbow.rotation.set(-0.22, 0, 0);
    this.rightShoulder.rotation.set(0, 0, -0.14);
    this.rightElbow.rotation.set(-0.22, 0, 0);
    this.leftHip.rotation.set(0, 0, 0);
    this.leftKnee.rotation.set(0, 0, 0);
    this.rightHip.rotation.set(0, 0, 0);
    this.rightKnee.rotation.set(0, 0, 0);
    this.contactShadow.scale.set(1, 1, 1);
    (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.6;
  }

  private groundHipsForLegs(preferredY: number, minKneeClearance = 0.065, minSoleClearance = 0.012): number {
    const lHipX = this.leftHip.rotation.x;
    const lKneeX = this.leftKnee.rotation.x;
    const rHipX = this.rightHip.rotation.x;
    const rKneeX = this.rightKnee.rotation.x;

    const lKneeDy = -0.048 - 0.425 * Math.cos(lHipX);
    const lSoleDy = lKneeDy - 0.485 * Math.cos(lHipX + lKneeX);
    const rKneeDy = -0.048 - 0.425 * Math.cos(rHipX);
    const rSoleDy = rKneeDy - 0.485 * Math.cos(rHipX + rKneeX);

    const req = Math.max(
      -lKneeDy + minKneeClearance,
      -lSoleDy + minSoleClearance,
      -rKneeDy + minKneeClearance,
      -rSoleDy + minSoleClearance
    );
    return Math.max(preferredY, req);
  }

  public updatePose(
    anim: PlayerAnimState,
    time: number,
    progress = 0,
    diveTargetX = 0,
    diveTargetY = 0.4
  ): void {
    if (anim === 'idle') {
      const breath = Math.sin(time * 2.1) * 0.011;
      const shift = Math.sin(time * 1.15) * 0.016;
      this.hips.rotation.set(0, Math.sin(time * 0.9) * 0.03, shift * 0.5);
      this.spine.rotation.set(0.09 + breath * 0.8, -0.05, -shift * 0.35);
      this.headGroup.rotation.set(-0.06, Math.sin(time * 1.1) * 0.06, 0);
      this.leftHip.rotation.set(0.08, 0, -0.055);
      this.leftKnee.rotation.set(-0.15, 0, 0);
      this.rightHip.rotation.set(-0.05, 0, 0.055);
      this.rightKnee.rotation.set(-0.1, 0, 0);
      this.hips.position.set(shift, this.groundHipsForLegs(0.95 + breath), 0);
      this.leftShoulder.rotation.set(0.12, 0, 0.22 + breath * 1.3);
      this.leftElbow.rotation.set(-0.46, 0, 0);
      this.rightShoulder.rotation.set(-0.04, 0, -0.22 - breath * 1.3);
      this.rightElbow.rotation.set(-0.42, 0, 0);
      this.contactShadow.scale.set(1.04, 1.0, 1);
      return;
    }

    if (anim === 'runup') {
      const stride = time * 14.5;
      const bounce = Math.abs(Math.sin(stride)) * 0.068;
      this.hips.rotation.set(0, Math.sin(stride) * 0.15, Math.cos(stride) * 0.05);
      this.spine.rotation.set(0.3, -Math.sin(stride) * 0.14, 0);
      this.headGroup.rotation.set(-0.24, 0, 0);
      const legSwing = Math.sin(stride) * 0.74;
      this.leftHip.rotation.set(legSwing, 0, -0.04);
      this.leftKnee.rotation.set(-Math.max(0.1, -Math.cos(stride) * 0.68 + 0.36), 0, 0);
      this.rightHip.rotation.set(-legSwing, 0, 0.04);
      this.rightKnee.rotation.set(-Math.max(0.1, Math.cos(stride) * 0.68 + 0.36), 0, 0);
      this.hips.position.set(0, this.groundHipsForLegs(0.94 + bounce), 0);
      this.leftShoulder.rotation.set(-legSwing * 0.82, 0, 0.22);
      this.leftElbow.rotation.set(-1.02, 0, 0);
      this.rightShoulder.rotation.set(legSwing * 0.82, 0, -0.22);
      this.rightElbow.rotation.set(-1.02, 0, 0);
      return;
    }

    if (anim === 'runup_stutter') {
      // Realistic Jorginho/Neymar check-step hesitation with subtle shoulder drop & head fake
      const sway = Math.sin(time * 9.5) * 0.08;
      this.hips.rotation.set(0, sway * 1.4, -0.06);
      this.spine.rotation.set(0.24, -sway * 1.8, 0.09);
      this.headGroup.rotation.set(-0.14, Math.sin(time * 8) * 0.14, 0);
      this.leftHip.rotation.set(0.28, 0, -0.07);
      this.leftKnee.rotation.set(-0.48, 0, 0);
      this.rightHip.rotation.set(0.08, 0, 0.08);
      this.rightKnee.rotation.set(-0.34, 0, 0);
      this.hips.position.set(sway * 0.35, this.groundHipsForLegs(0.9), 0);
      this.leftShoulder.rotation.set(-0.22, 0, 0.56);
      this.leftElbow.rotation.set(-0.85, 0, 0);
      this.rightShoulder.rotation.set(0.18, 0, -0.44);
      this.rightElbow.rotation.set(-0.78, 0, 0);
      return;
    }

    if (anim === 'kick') {
      const p = Math.max(0, Math.min(1, progress));
      const snap = p < 0.3 ? -p / 0.3 : -1 + ((p - 0.3) / 0.38) * 2.25;
      const c = Math.max(-1.05, Math.min(1.25, snap));
      this.hips.rotation.set(0, c * 0.3, -0.1);
      this.spine.rotation.set(0.28 - c * 0.24, -c * 0.22, 0.12);
      this.headGroup.rotation.set(-0.16, c * 0.14, 0);
      this.leftHip.rotation.set(0.12, 0, -0.05);
      this.leftKnee.rotation.set(-0.16, 0, 0);
      this.rightHip.rotation.set(c * 0.96, 0, 0.05);
      this.rightKnee.rotation.set(c < 0 ? -1.12 : -Math.max(0.08, 0.52 - c * 0.42), 0, 0);
      this.hips.position.set(0, this.groundHipsForLegs(0.96 + Math.max(0, c) * 0.025), 0);
      this.leftShoulder.rotation.set(-0.36 - c * 0.32, 0, 0.88);
      this.leftElbow.rotation.set(-0.52, 0, 0);
      this.rightShoulder.rotation.set(0.45 + c * 0.2, 0, -0.52);
      this.rightElbow.rotation.set(-0.64, 0, 0);
      return;
    }

    if (anim === 'kick_panenka') {
      // Delicate upright controlled chip scoop (short backswing, poised loft follow-through)
      const p = Math.max(0, Math.min(1, progress));
      const c = p < 0.35 ? (-p / 0.35) * 0.52 : -0.52 + ((p - 0.35) / 0.65) * 1.15;
      this.hips.rotation.set(0, c * 0.18, -0.04);
      this.spine.rotation.set(0.14 - c * 0.18, -c * 0.12, 0.05);
      this.headGroup.rotation.set(-0.1, c * 0.08, 0);
      this.leftHip.rotation.set(0.1, 0, -0.05);
      this.leftKnee.rotation.set(-0.14, 0, 0);
      this.rightHip.rotation.set(c * 0.72, 0, 0.04);
      this.rightKnee.rotation.set(c < 0 ? -0.68 : -Math.max(0.08, 0.36 - c * 0.24), 0, 0);
      this.hips.position.set(0, this.groundHipsForLegs(0.96), 0);
      this.leftShoulder.rotation.set(-0.22 - c * 0.2, 0, 0.62);
      this.leftElbow.rotation.set(-0.5, 0, 0);
      this.rightShoulder.rotation.set(0.28, 0, -0.42);
      this.rightElbow.rotation.set(-0.55, 0, 0);
      return;
    }

    if (anim === 'celebrate_slide') {
      // Smooth eased drop onto both knees with shins tucked neatly behind thighs ON TOP of the grass
      const raw = Math.min(1, progress * 1.65);
      const p = raw * raw * (3 - 2 * raw);
      this.hips.rotation.set(0, 0, 0);
      this.spine.rotation.set(-0.24 * p, 0, 0);
      this.headGroup.rotation.set(-0.2 * p, Math.sin(time * 3) * 0.1, 0);
      this.leftHip.rotation.set(0.18 * p, 0, -0.14);
      this.leftKnee.rotation.set(-1.66 * p, 0, 0);
      this.rightHip.rotation.set(0.16 * p, 0, 0.14);
      this.rightKnee.rotation.set(-1.68 * p, 0, 0);
      // Exact kinematic grounding guarantees neither knees nor cleats EVER dip below y=0!
      this.hips.position.set(0, this.groundHipsForLegs(0.53, 0.072, 0.022), 0);
      const sway = Math.sin(time * 6) * 0.08;
      this.leftShoulder.rotation.set(-0.45, 0, 1.42 + sway);
      this.leftElbow.rotation.set(-0.24, 0, 0);
      this.rightShoulder.rotation.set(-0.45, 0, -1.42 - sway);
      this.rightElbow.rotation.set(-0.24, 0, 0);
      this.contactShadow.scale.set(1.38, 1.28, 1);
      return;
    }

    if (anim === 'celebrate_jump') {
      const jump = Math.abs(Math.sin(time * 6.4)) * 0.34;
      const pump = Math.sin(time * 10) * 0.24;
      this.hips.rotation.set(0, Math.sin(time * 3) * 0.18, 0);
      this.spine.rotation.set(-0.14, 0, 0);
      this.headGroup.rotation.set(-0.22, 0, 0);
      this.leftShoulder.rotation.set(-2.5 + pump, 0, 0.35);
      this.leftElbow.rotation.set(-0.55, 0, 0);
      this.rightShoulder.rotation.set(-2.5 - pump, 0, -0.35);
      this.rightElbow.rotation.set(-0.55, 0, 0);
      this.leftHip.rotation.set(0.12, 0, -0.14);
      this.leftKnee.rotation.set(jump > 0.1 ? -0.52 : -0.1, 0, 0);
      this.rightHip.rotation.set(0.12, 0, 0.14);
      this.rightKnee.rotation.set(jump > 0.1 ? -0.52 : -0.1, 0, 0);
      this.hips.position.set(0, this.groundHipsForLegs(0.96 + jump), 0);
      this.contactShadow.scale.set(1 - jump * 0.35, 1 - jump * 0.35, 1);
      return;
    }

    if (anim === 'disappointed') {
      this.hips.rotation.set(0, 0, 0);
      this.spine.rotation.set(0.3, Math.sin(time * 2) * 0.05, 0);
      this.headGroup.rotation.set(0.34, Math.sin(time * 3.5) * 0.12, 0);
      this.leftShoulder.rotation.set(-2.22, 0, 0.65);
      this.leftElbow.rotation.set(-1.35, 0, 0);
      this.rightShoulder.rotation.set(-2.22, 0, -0.65);
      this.rightElbow.rotation.set(-1.35, 0, 0);
      this.leftHip.rotation.set(0.08, 0, -0.06);
      this.leftKnee.rotation.set(-0.14, 0, 0);
      this.rightHip.rotation.set(-0.04, 0, 0.06);
      this.rightKnee.rotation.set(-0.12, 0, 0);
      this.hips.position.set(0, this.groundHipsForLegs(0.95), 0);
      return;
    }

    if (anim === 'keeper_idle') {
      const bounce = Math.abs(Math.sin(time * 4.5)) * 0.026;
      const sway = Math.sin(time * 2.5) * 0.045;
      this.hips.rotation.set(0, 0, 0);
      this.spine.rotation.set(0.32, 0, 0);
      this.headGroup.rotation.set(-0.28, 0, 0);
      this.leftHip.rotation.set(0.42, 0, -0.22);
      this.leftKnee.rotation.set(-0.66, 0, 0);
      this.rightHip.rotation.set(0.42, 0, 0.22);
      this.rightKnee.rotation.set(-0.66, 0, 0);
      this.hips.position.set(sway, this.groundHipsForLegs(0.89 + bounce), 0);
      this.leftShoulder.rotation.set(-0.88, 0, 0.52);
      this.leftElbow.rotation.set(-0.9, 0, 0);
      this.rightShoulder.rotation.set(-0.88, 0, -0.52);
      this.rightElbow.rotation.set(-0.9, 0, 0);
      this.contactShadow.scale.set(1.22, 1.0, 1);
      return;
    }

    if (anim === 'keeper_dive') {
      const p = Math.max(0, Math.min(1, progress));
      const side = diveTargetX < -0.14 ? -1 : diveTargetX > 0.14 ? 1 : 0;
      if (side === 0) {
        const reach = Math.sin(Math.min(1, p * 1.4) * Math.PI);
        this.hips.position.set(0, 0.92 + reach * (diveTargetY > 0.55 ? 0.4 : 0.05), 0);
        this.hips.rotation.set(0, 0, 0);
        this.spine.rotation.set(0.18 - reach * 0.2, 0, 0);
        this.leftHip.rotation.set(0.12, 0, -0.12);
        this.leftKnee.rotation.set(-0.22, 0, 0);
        this.rightHip.rotation.set(0.12, 0, 0.12);
        this.rightKnee.rotation.set(-0.22, 0, 0);
        this.leftShoulder.rotation.set(-2.3 * Math.max(0.45, reach), 0, 0.35);
        this.leftElbow.rotation.set(-0.22, 0, 0);
        this.rightShoulder.rotation.set(-2.3 * Math.max(0.45, reach), 0, -0.35);
        this.rightElbow.rotation.set(-0.22, 0, 0);
        return;
      }

      // Visually unambiguous dive height: low dives stay flat on grass, high dives soar & stay airborne through impact!
      const isLowDive = diveTargetY < 0.5;
      let yHeight: number;
      if (isLowDive) {
        const dropT = Math.min(1, p / 0.52);
        yHeight = 0.86 + (0.24 - 0.86) * (1 - Math.pow(1 - dropT, 2.2));
      } else {
        const peakHeight = 1.02 + diveTargetY * 0.72;
        if (p < 0.58) {
          const upT = p / 0.58;
          yHeight = 0.88 + (peakHeight - 0.88) * Math.sin(upT * (Math.PI / 2));
        } else {
          // Stay near glove-contact height through ball arrival (p=0.58..1.0), easing down gently
          const hangT = (p - 0.58) / 0.42;
          yHeight = peakHeight - hangT * hangT * 0.28;
        }
      }

      const stretchRoll = Math.min(1, p * 2.15);
      const rollAngle = isLowDive ? 1.56 : 1.08;
      this.hips.position.set(0, Math.max(0.24, yHeight), 0);
      this.hips.rotation.set(0, 0, -side * stretchRoll * rollAngle);
      this.spine.rotation.set(0.08, 0, 0);
      this.headGroup.rotation.set(0, side * 0.24, side * (isLowDive ? 0.36 : 0.2));

      this.leftShoulder.rotation.set(-2.78, 0, isLowDive ? 0.08 : 0.22);
      this.leftElbow.rotation.set(-0.08, 0, 0);
      this.rightShoulder.rotation.set(-2.78, 0, isLowDive ? -0.08 : -0.22);
      this.rightElbow.rotation.set(-0.08, 0, 0);

      this.leftHip.rotation.set(0.08, 0, -0.08);
      this.leftKnee.rotation.set(side < 0 ? -0.34 : -0.1, 0, 0);
      this.rightHip.rotation.set(-0.08, 0, 0.08);
      this.rightKnee.rotation.set(side > 0 ? -0.34 : -0.1, 0, 0);

      this.contactShadow.scale.set(1.72, 1.08, 1);
      (this.contactShadow.material as THREE.MeshBasicMaterial).opacity =
        0.3 + (1 - Math.min(1, Math.max(0, yHeight - 0.24))) * 0.4;
      return;
    }

    if (anim === 'keeper_celebrate') {
      const hop = Math.abs(Math.sin(time * 7.2)) * 0.22;
      const fistPump = Math.sin(time * 11.5) * 0.26;
      this.hips.rotation.set(0, Math.sin(time * 3.2) * 0.16, 0);
      this.spine.rotation.set(-0.12, 0, 0);
      this.headGroup.rotation.set(-0.22, 0, 0);
      this.leftShoulder.rotation.set(-2.55 + fistPump, 0, 0.38);
      this.leftElbow.rotation.set(-0.62, 0, 0);
      this.rightShoulder.rotation.set(-2.55 - fistPump, 0, -0.38);
      this.rightElbow.rotation.set(-0.62, 0, 0);
      this.leftHip.rotation.set(0.1, 0, -0.14);
      this.leftKnee.rotation.set(hop > 0.08 ? -0.44 : -0.08, 0, 0);
      this.rightHip.rotation.set(0.1, 0, 0.14);
      this.rightKnee.rotation.set(hop > 0.08 ? -0.44 : -0.08, 0, 0);
      this.hips.position.set(0, this.groundHipsForLegs(0.95 + hop), 0);
      this.contactShadow.scale.set(1.1 - hop * 0.35, 1.0 - hop * 0.3, 1);
      return;
    }

    if (anim === 'keeper_sad') {
      const raw = Math.min(1, progress * 1.5);
      const p = raw * raw * (3 - 2 * raw);
      this.hips.rotation.set(0, 0, 0);
      this.spine.rotation.set(0.38 * p, 0, 0);
      this.headGroup.rotation.set(0.28 * p, 0, 0);
      this.leftHip.rotation.set(0.18 * p, 0, -0.14);
      this.leftKnee.rotation.set(-1.66 * p, 0, 0);
      this.rightHip.rotation.set(0.18 * p, 0, 0.14);
      this.rightKnee.rotation.set(-1.66 * p, 0, 0);
      // Exact kinematic grounding keeps knees & shins cleanly ON TOP of grass turf!
      this.hips.position.set(0, this.groundHipsForLegs(0.53, 0.072, 0.022), 0);
      this.leftShoulder.rotation.set(-0.55, 0, 0.28);
      this.leftElbow.rotation.set(-0.8, 0, 0);
      this.rightShoulder.rotation.set(-0.55, 0, -0.28);
      this.rightElbow.rotation.set(-0.8, 0, 0);
      this.contactShadow.scale.set(1.25, 1.15, 1);
    }
  }

  public dispose(): void {
    this.jerseyTex?.dispose();
    this.faceTex?.dispose();
    this.tagTex?.dispose();
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      } else if (obj instanceof THREE.Sprite) {
        obj.material.dispose();
      }
    });
  }
}
