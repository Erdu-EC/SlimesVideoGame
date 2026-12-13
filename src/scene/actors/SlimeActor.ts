import * as THREE from "three";
import {
  ELEMENT_COLORS,
  SLIME_GROWTH_SCALE_RANGE,
  SLIME_MIN_GROWTH_SCALE,
  SLIME_REPRODUCTIVE_ANIMATION_SECONDS,
  isInRiver,
} from "../../game/gameConfig";
import type { SlimeState } from "../../game/model";
import { getSlimeFluidity, getSlimeSoftness, getSlimeWaterBuoyancy } from "../../game/slimePhysics";

const CORE_COLORS: Readonly<Record<SlimeState["element"], number>> = {
  neutral: 0xd4ffe4,
  fire: 0xffe87a,
  ice: 0xeeffff,
  glow: 0xccfff2,
  acid: 0xf4ff88,
  magma: 0xffd055,
  flash: 0xf2dcff,
};

export class SlimeActor {
  readonly root = new THREE.Group();
  private bodyGeometry: THREE.BufferGeometry;
  private readonly body: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
  private readonly innerCore: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly selectRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private readonly wildRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private readonly tameRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private readonly shadow: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  private readonly face = new THREE.Group();
  private readonly eyes: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly mouth: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>;
  private readonly accessory = new THREE.Group();
  private readonly fxGroup = new THREE.Group();
  private readonly fxParticles: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly heart: THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;
  private auraLight: THREE.PointLight | null = null;
  private readonly coreBaseColor = new THREE.Color();
  private readonly genomeColor = new THREE.Color();
  private readonly baseScale = new THREE.Vector3(1, 1, 1);
  private basePositions: Float32Array;
  private readonly phase: number;
  private lastElement: SlimeState["element"];
  private lastConsistency: SlimeState["consistency"];

  constructor(slime: SlimeState) {
    this.phase = seedFromId(slime.id);
    this.lastElement = slime.element;
    this.lastConsistency = slime.consistency;
    this.root.name = `slime-${slime.id}`;

    this.bodyGeometry = createBodyGeometry(slime.element);
    this.basePositions = new Float32Array(this.bodyGeometry.attributes.position.array);
    const color = ELEMENT_COLORS[slime.element];

    // Smooth glossy jelly material with proper depthWrite so there are NO sorting glitches
    const material = new THREE.MeshPhysicalMaterial({
      color,
      roughness: slime.element === "ice" ? 0.14 : 0.09,
      metalness: 0.02,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      transparent: true,
      opacity: 0.9,
      depthWrite: true,
      sheen: 0.55,
      sheenColor: new THREE.Color(CORE_COLORS[slime.element]),
      emissive: color,
      emissiveIntensity: getEmissive(slime.element),
    });

    this.body = new THREE.Mesh(this.bodyGeometry, material);
    this.body.position.y = 0.48;
    this.body.castShadow = true;
    this.body.receiveShadow = true;
    this.body.renderOrder = 2;
    this.root.add(this.body);

    // Subtle inner glowing nucleus tucked cleanly inside
    this.innerCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 14, 10),
      new THREE.MeshBasicMaterial({
        color: CORE_COLORS[slime.element],
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
      }),
    );
    this.innerCore.position.set(0, -0.02, 0);
    this.innerCore.renderOrder = 1;
    this.body.add(this.innerCore);

    // Soft wet specular highlight on top-left curve
    const shine = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 12, 8),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
      }),
    );
    shine.position.set(-0.2, 0.34, 0.25);
    shine.scale.set(1.35, 0.62, 0.65);
    shine.renderOrder = 3;
    this.body.add(shine);

    // Grounded contact shadow
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.68, 24),
      new THREE.MeshBasicMaterial({
        color: 0x091012,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.02;
    this.root.add(this.shadow);

    // Selection ring (colony)
    this.selectRing = new THREE.Mesh(
      new THREE.RingGeometry(0.76, 0.9, 32),
      new THREE.MeshBasicMaterial({
        color: 0x7effb2,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      }),
    );
    this.selectRing.rotation.x = -Math.PI / 2;
    this.selectRing.position.y = 0.05;
    this.selectRing.visible = false;
    this.root.add(this.selectRing);

    // Wild indicator ring
    this.wildRing = new THREE.Mesh(
      new THREE.RingGeometry(0.78, 0.88, 24),
      new THREE.MeshBasicMaterial({
        color: 0xffd070,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.58,
        depthWrite: false,
      }),
    );
    this.wildRing.rotation.x = -Math.PI / 2;
    this.wildRing.position.y = 0.045;
    this.wildRing.visible = slime.faction === "wild";
    this.root.add(this.wildRing);

    this.tameRing = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1.04, 48),
      new THREE.MeshBasicMaterial({ color: 0x7effb2, side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthWrite: false }),
    );
    this.tameRing.rotation.x = -Math.PI / 2;
    this.tameRing.position.y = 0.06;
    this.tameRing.visible = false;
    this.root.add(this.tameRing);

    this.syncAuraLight(slime.element);

    // Expressive face with clean renderOrder so it never clips into the body
    this.mouth = new THREE.Mesh(
      new THREE.TorusGeometry(0.052, 0.015, 6, 12, Math.PI),
      new THREE.MeshBasicMaterial({ color: 0x16221e }),
    );
    this.makeFace();
    this.body.add(this.face);

    // Social heart icon
    const hs = new THREE.Shape();
    hs.moveTo(0, -0.2);
    hs.bezierCurveTo(-0.38, 0.04, -0.22, 0.32, 0, 0.14);
    hs.bezierCurveTo(0.22, 0.32, 0.38, 0.04, 0, -0.2);
    this.heart = new THREE.Mesh(
      new THREE.ShapeGeometry(hs),
      new THREE.MeshBasicMaterial({ color: 0xff7e88, side: THREE.DoubleSide, transparent: true, depthWrite: false }),
    );
    this.heart.scale.setScalar(0.35);
    this.heart.visible = false;
    this.root.add(this.heart);

    this.root.add(this.accessory);
    this.root.add(this.fxGroup);
    this.buildAccessory(slime);
    this.buildElementalFX(slime.element);
    this.setConsistencyScale(slime.consistency);
  }

  update(slime: SlimeState, elapsed: number, frozenUnderfoot = false): void {
    if (this.lastElement !== slime.element || this.lastConsistency !== slime.consistency) {
      this.rebuildAppearance(slime);
    }

    const speed = Math.hypot(slime.velocityX, slime.velocityY);
    const floating = isInRiver(slime.x, slime.y) && !frozenUnderfoot
      ? getSlimeWaterBuoyancy(slime)
      : 0;
    const travel = THREE.MathUtils.clamp(speed / 1.4, 0, 1);
    const growthScale = SLIME_MIN_GROWTH_SCALE + slime.growth * SLIME_GROWTH_SCALE_RANGE;
    const pPhase = slime.pulsePhase;
    const reproductiveProgress = THREE.MathUtils.clamp(
      1 - slime.reactionTime / SLIME_REPRODUCTIVE_ANIMATION_SECONDS,
      0,
      1,
    );
    const divisionPulse = slime.reaction === "dividing" ? Math.sin(reproductiveProgress * Math.PI) : 0;
    const fusionPulse = slime.reaction === "fusing" ? Math.sin(reproductiveProgress * Math.PI) : 0;
    const isHatching = slime.reaction === "hatching";
    const emergenceScale = isHatching ? 0.06 + 0.94 * THREE.MathUtils.smoothstep(reproductiveProgress, 0, 1) : 1;
    const separationProgress = isHatching ? THREE.MathUtils.smoothstep(reproductiveProgress, 0, 1) : 1;
    const reactionProgress = THREE.MathUtils.clamp(1 - slime.reactionTime / 0.62, 0, 1);
    const attackPulse = slime.reaction === "attacking" ? Math.sin(reactionProgress * Math.PI) : 0;
    const eatingPulse = slime.reaction === "eating" ? Math.sin(elapsed * 12 + this.phase) * 0.06 : 0;
    const tameCelebration = slime.reaction === "tamed"
      ? Math.sin(THREE.MathUtils.clamp(1 - slime.reactionTime / 2, 0, 1) * Math.PI)
      : 0;
    const impactDirectionLength = Math.hypot(slime.impactX, slime.impactY) || 1;
    const lunge = slime.reaction === "attacking" ? attackPulse * 0.38 : 0;
    const fusionDistance = Math.hypot(slime.birthOffsetX, slime.birthOffsetY) || 1;
    const convergence = slime.reaction === "fusing"
      ? Math.sin(reproductiveProgress * Math.PI) * Math.min(0.65, fusionDistance * 0.5) / fusionDistance
      : 0;
    this.root.position.set(
      slime.x - slime.birthOffsetX * (1 - separationProgress) + slime.birthOffsetX * convergence
        + slime.impactX / impactDirectionLength * lunge,
      0,
      slime.y - slime.birthOffsetY * (1 - separationProgress) + slime.birthOffsetY * convergence
        + slime.impactY / impactDirectionLength * lunge,
    );

    // Gentle, crease-free peristaltic vertex deformation
    const fluidity = getSlimeFluidity(slime);
    const softness = getSlimeSoftness(slime);
    const flow = fluidity
      * (slime.consistency === "slippery" ? 1.25 : slime.consistency === "gelatin" ? 1.0 : 0.65)
      * (1 - slime.solidification * 0.7);
    const impact = slime.impact * (1 - slime.solidification * 0.55);
    const impactLength = Math.hypot(slime.impactX, slime.impactY) || 1;
    const worldImpactX = slime.impactX / impactLength;
    const worldImpactZ = slime.impactY / impactLength;
    const cosHeading = Math.cos(this.root.rotation.y);
    const sinHeading = Math.sin(this.root.rotation.y);
    const impactLocalX = worldImpactX * cosHeading - worldImpactZ * sinHeading;
    const impactLocalZ = worldImpactX * sinHeading + worldImpactZ * cosHeading;
    const lateralSlip = THREE.MathUtils.clamp(
      (slime.velocityX * cosHeading - slime.velocityY * sinHeading) / 1.4,
      -1,
      1,
    ) * travel;
    const impactElasticity = softness * 0.36;
    const slippery = slime.consistency === "slippery";
    const pos = this.bodyGeometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i += 1) {
      const o = i * 3;
      const x = this.basePositions[o];
      const y = this.basePositions[o + 1];
      const z = this.basePositions[o + 2];
      const len = Math.hypot(x, y, z) || 1;
      const wave = Math.sin(pPhase - z * 2.6) * (0.024 + travel * 0.05) * flow
        + Math.sin(elapsed * 3.8 + y * 3.0 + x * 2.4 + this.phase) * (0.022 + slime.agitation * 0.065) * flow;
      // Smooth cushion flattening on the underside (no hard pinch/crease!)
      const bellyY = (y < 0 ? y * 0.76 : y) * (1 - impact * impactElasticity * 0.42);
      const along = x * impactLocalX + z * impactLocalZ;
      const across = -x * impactLocalZ + z * impactLocalX;
      const alongSquash = along * (1 - impact * impactElasticity * 0.72);
      const acrossBulge = across * (1 + impact * impactElasticity * 0.55);
      const impactRipple = Math.sin(elapsed * 26 - along * 5 + this.phase) * impact * impactElasticity * 0.055;
      const waistPinch = divisionPulse * Math.exp(-Math.abs(z) * 24) * 0.45;
      const splitSeparation = Math.sign(z) * divisionPulse * 0.075 * Math.min(1, Math.abs(z) * 8);
      const rearFlow = slippery ? THREE.MathUtils.smoothstep(-z, 0.02, 0.52) * travel : 0;
      const flowPulse = Math.sin(elapsed * (8 + travel * 3) - z * 9 + this.phase);
      const flowX = rearFlow * (lateralSlip * 0.28 + flowPulse * 0.03);
      const flowY = rearFlow * flowPulse * (0.008 + travel * 0.025);
      const flowZ = -rearFlow * (0.025 + travel * 0.12 + flowPulse * 0.018);
      pos.setXYZ(
        i,
        ((alongSquash * impactLocalX - acrossBulge * impactLocalZ) + (x / len) * wave + flowX) * (1 - waistPinch),
        (bellyY + (y / len) * wave * 0.75 + impactRipple + flowY) * (1 - waistPinch * 0.18),
        (alongSquash * impactLocalZ + acrossBulge * impactLocalX) + (z / len) * wave + flowZ + splitSeparation,
      );
    }
    pos.needsUpdate = true;
    this.bodyGeometry.computeVertexNormals();

    const hop = Math.abs(Math.sin(pPhase * 0.5)) * travel * 0.16 * (1 - slime.solidification * 0.75);
    const stretch = travel * (slippery ? 0.3 : 0.1);
    const hurtPulse = slime.reaction === "hurt" || slime.reaction === "chilled" ? slime.impact : 0;
    const elasticity = softness * 0.38;
    const squash = (1 - Math.abs(Math.sin(pPhase * 0.5))) * travel * 0.08
      + slime.impact * elasticity * (1 - slime.solidification * 0.55)
      + attackPulse * 0.16;
    const impactSpread = slime.impact * (slime.consistency === "shield" ? 0.08 : 0.18);

    this.body.scale.set(
      this.baseScale.x * growthScale * emergenceScale * (1 - stretch * 0.2 + impactSpread - tameCelebration * 0.06 + divisionPulse * 0.16 + fusionPulse * 0.12 + eatingPulse * 0.35),
      this.baseScale.y * growthScale * emergenceScale * (1 - squash + Math.sin(pPhase) * 0.035 + tameCelebration * 0.22 + divisionPulse * 0.2 + fusionPulse * 0.12 + eatingPulse),
      this.baseScale.z * growthScale * emergenceScale * (1 + stretch * 0.5 + impactSpread + attackPulse * 0.48 - tameCelebration * 0.04 - divisionPulse * 0.12 + fusionPulse * 0.12 - eatingPulse * 0.25),
    );
    const waterBob = floating * (0.045 + Math.sin(elapsed * 2.7 + this.phase) * 0.035);
    this.body.position.y = (0.45 * growthScale + hop + attackPulse * 0.1 + tameCelebration * 0.38 - hurtPulse * 0.08 + eatingPulse * 0.12) * emergenceScale
      + waterBob;

    const corePulse = 0.82 + Math.sin(elapsed * (2.6 + slime.genome.luminescence * 3.2) + this.phase) * 0.18;
    this.coreBaseColor.setHex(CORE_COLORS[slime.element]);
    this.genomeColor.setRGB(
      slime.genome.heatTolerance * 0.82 + slime.genome.luminescence * 0.18,
      slime.genome.acidTolerance * 0.78 + slime.genome.luminescence * 0.22,
      slime.genome.coldTolerance * 0.8 + slime.genome.luminescence * 0.2,
    );
    this.coreBaseColor.lerp(this.genomeColor, 0.2 + slime.genome.luminescence * 0.16);
    this.innerCore.material.color.copy(this.coreBaseColor);
    this.innerCore.material.opacity = 0.38 + slime.genome.luminescence * 0.3 + corePulse * 0.12 + fusionPulse * 0.16;
    this.innerCore.scale.setScalar((0.82 + slime.genome.luminescence * 0.22) * corePulse);
    this.innerCore.rotation.y = elapsed * (0.25 + slime.genome.mobility * 0.8) + this.phase;
    this.innerCore.rotation.x = Math.sin(elapsed * 1.7 + this.phase) * slime.genome.acidTolerance * 0.22;
    this.body.material.emissiveIntensity = getEmissive(slime.element) + divisionPulse * 0.12 + fusionPulse * 0.35;

    // Smooth pulsing aura light
    if (this.auraLight) {
      const flicker = 0.88 + Math.sin(elapsed * 10 + this.phase) * 0.12 + Math.cos(elapsed * 6.5 + this.phase) * 0.08;
      this.auraLight.intensity = (1.4 + slime.genome.luminescence * 2.8) * flicker;
      this.auraLight.color.copy(this.coreBaseColor);
    }

    // Subtle organic elemental particle motion
    this.animateElementalFX(slime.element, elapsed, growthScale * emergenceScale);

    // Selection & wild rings
    this.selectRing.visible = slime.selected;
    this.selectRing.scale.setScalar(growthScale * (1 + Math.sin(elapsed * 5) * 0.04));
    this.wildRing.visible = slime.faction === "wild";
    if (slime.faction === "wild") {
      this.wildRing.material.color.setHex(slime.tameProgress > 0.1 ? 0x7effb2 : 0xffd070);
      this.wildRing.scale.setScalar(growthScale * (1 + slime.tameProgress * 0.16));
      this.wildRing.material.opacity = 0.42 + slime.agitation * 0.3 + slime.tameProgress * 0.2;
    }
    this.tameRing.visible = slime.faction === "wild" && slime.tameProgress > 0.005;
    this.tameRing.scale.setScalar(growthScale * (1 + Math.sin(elapsed * 5) * 0.025));
    this.tameRing.material.opacity = 0.72 + Math.sin(elapsed * 7) * 0.18;
    this.tameRing.geometry.setDrawRange(
      0,
      Math.floor((this.tameRing.geometry.index?.count ?? 0) * slime.tameProgress),
    );

    // Smooth heading & camera-facing face
    if (speed > 0.1) {
      const targetRot = Math.atan2(slime.velocityX, slime.velocityY);
      const diff = Math.atan2(Math.sin(targetRot - this.root.rotation.y), Math.cos(targetRot - this.root.rotation.y));
      this.root.rotation.y += diff * 0.14;
    }
    const camAngle = Math.PI / 4;
    const faceOffset = slime.element === "ice" ? 0.35 : 0.44;
    const headingFromCamera = Math.atan2(
      Math.sin(this.root.rotation.y - camAngle),
      Math.cos(this.root.rotation.y - camAngle),
    );
    const faceAngle = camAngle + headingFromCamera * travel - this.root.rotation.y;
    this.face.rotation.y = faceAngle;
    this.face.rotation.x = -0.45;
    this.face.position.set(
      Math.sin(faceAngle) * faceOffset,
      0.24,
      Math.cos(faceAngle) * faceOffset,
    );
    this.face.scale.setScalar(1.06);

    const blinkCycle = (elapsed + this.phase) % 4.3;
    const blink = blinkCycle > 4.08 ? Math.sin(((blinkCycle - 4.08) / 0.22) * Math.PI) : 0;
    for (const eye of this.eyes) {
      const attackSquint = slime.reaction === "attacking" ? 0.3 : slime.reaction === "hurt" ? 1.35 : 1;
      eye.scale.y = Math.max(0.14, (slime.reaction === "steaming" ? 1.2 : attackSquint) * (1 - blink));
    }
    this.mouth.scale.y = slime.reaction === "eating"
      ? 0.5 + Math.abs(Math.sin(elapsed * 10)) * 0.85
      : slime.reaction === "attacking"
        ? 1.2 + attackPulse * 0.8
        : slime.reaction === "hurt"
          ? 0.42
          : 0.92;

    const bonding = slime.faction === "wild" && slime.tameProgress > 0.02;
    this.heart.visible = slime.reaction === "playful" || slime.reaction === "tamed" || bonding;
    this.heart.material.color.setHex(slime.reaction === "tamed" ? 0xffd66e : bonding ? 0x7effb2 : 0xff7e88);
    this.heart.material.opacity = slime.reaction === "tamed"
      ? 1 - (1 - tameCelebration) * 0.55
      : bonding
        ? 0.76 + Math.sin(elapsed * 8 + this.phase) * 0.18
        : 1;
    this.heart.position.y = (1.3 + (slime.reaction === "tamed"
      ? (1 - slime.reactionTime / 2) * 0.75
      : bonding
        ? 0.18 + slime.tameProgress * 0.32 + Math.sin(elapsed * 6 + this.phase) * 0.05
        : Math.sin(elapsed * 6 + this.phase) * 0.08)) * growthScale;
    this.heart.scale.setScalar((0.35 + tameCelebration * 0.34 + (bonding ? slime.tameProgress * 0.18 : 0)) * growthScale);
    this.heart.rotation.y = camAngle - this.root.rotation.y;

    this.accessory.scale.setScalar(growthScale * emergenceScale);
    this.accessory.position.y = hop;
    this.accessory.rotation.z = Math.sin(elapsed * 2.8 + this.phase) * 0.04;
    this.shadow.scale.setScalar(growthScale * (1 + hop * 0.25));
  }

  dispose(): void {
    this.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.geometry) return;
      mesh.geometry.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) m?.dispose();
    });
  }

  private rebuildAppearance(slime: SlimeState): void {
    this.lastElement = slime.element;
    this.lastConsistency = slime.consistency;
    const old = this.bodyGeometry;
    this.bodyGeometry = createBodyGeometry(slime.element);
    this.body.geometry = this.bodyGeometry;
    this.basePositions = new Float32Array(this.bodyGeometry.attributes.position.array);
    old.dispose();

    const color = ELEMENT_COLORS[slime.element];
    this.body.material.color.setHex(color);
    this.body.material.emissive.setHex(color);
    this.body.material.emissiveIntensity = getEmissive(slime.element);
    this.body.material.sheenColor.setHex(CORE_COLORS[slime.element]);
    this.innerCore.material.color.setHex(CORE_COLORS[slime.element]);
    this.syncAuraLight(slime.element);
    this.setConsistencyScale(slime.consistency);
    this.buildAccessory(slime);
    this.buildElementalFX(slime.element);
  }

  private syncAuraLight(element: SlimeState["element"]): void {
    const needsLight = element === "fire" || element === "magma" || element === "glow" || element === "flash";
    const color = ELEMENT_COLORS[element];
    if (needsLight) {
      if (!this.auraLight) {
        this.auraLight = new THREE.PointLight(color, element === "magma" ? 4.0 : 2.8, 9.5);
        this.auraLight.position.set(0, 1.1, 0);
        this.root.add(this.auraLight);
      } else {
        this.auraLight.color.setHex(color);
      }
    } else if (this.auraLight) {
      this.root.remove(this.auraLight);
      this.auraLight = null;
    }
  }

  private buildElementalFX(element: SlimeState["element"]): void {
    while (this.fxGroup.children.length > 0) {
      const c = this.fxGroup.children[0];
      this.fxGroup.remove(c);
      disposeObj(c);
    }
    this.fxParticles.length = 0;

    if (element === "fire" || element === "magma") {
      // Soft glowing ember droplets (instead of mechanical floating cones!)
      for (let i = 0; i < 6; i += 1) {
        const ember = new THREE.Mesh(
          new THREE.SphereGeometry(0.085, 8, 6),
          new THREE.MeshBasicMaterial({
            color: i % 2 === 0 ? 0xffe066 : 0xff7022,
            transparent: true,
            opacity: 0.85,
            depthWrite: false,
          }),
        );
        ember.renderOrder = 4;
        this.fxGroup.add(ember);
        this.fxParticles.push(ember);
      }
    } else if (element === "ice") {
      // Delicate orbiting frost crystals outside the rounded cube
      for (let i = 0; i < 4; i += 1) {
        const shard = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.085, 0),
          new THREE.MeshBasicMaterial({
            color: 0xe6fbff,
            transparent: true,
            opacity: 0.78,
            depthWrite: false,
          }),
        );
        shard.renderOrder = 4;
        this.fxGroup.add(shard);
        this.fxParticles.push(shard);
      }
    } else if (element === "acid") {
      // Soft fizzing lime bubbles above the dome
      for (let i = 0; i < 5; i += 1) {
        const bubble = new THREE.Mesh(
          new THREE.SphereGeometry(0.075, 8, 6),
          new THREE.MeshBasicMaterial({
            color: 0xd4ff4d,
            transparent: true,
            opacity: 0.78,
            depthWrite: false,
          }),
        );
        bubble.renderOrder = 4;
        this.fxGroup.add(bubble);
        this.fxParticles.push(bubble);
      }
    } else if (element === "glow" || element === "flash") {
      // Soft drifting bioluminescent firefly spores
      for (let i = 0; i < 5; i += 1) {
        const mote = new THREE.Mesh(
          new THREE.SphereGeometry(0.068, 8, 6),
          new THREE.MeshBasicMaterial({
            color: CORE_COLORS[element],
            transparent: true,
            opacity: 0.8,
            depthWrite: false,
          }),
        );
        mote.renderOrder = 4;
        this.fxGroup.add(mote);
        this.fxParticles.push(mote);
      }
    }
  }

  private animateElementalFX(element: SlimeState["element"], elapsed: number, scale: number): void {
    const count = this.fxParticles.length;
    if (count === 0) return;

    for (let i = 0; i < count; i += 1) {
      const p = this.fxParticles[i];
      const t = (elapsed * (element === "fire" || element === "magma" ? 1.25 : 0.75) + i / count + this.phase) % 1;
      const angle = (i / count) * Math.PI * 2 + elapsed * 1.1;

      if (element === "fire" || element === "magma") {
        const r = (0.12 + (1 - t) * 0.28) * scale;
        p.position.set(Math.cos(angle) * r, (0.72 + t * 0.95) * scale, Math.sin(angle) * r);
        p.scale.setScalar((0.5 + (1 - t) * 0.65) * scale);
        p.material.opacity = Math.sin(t * Math.PI) * 0.9;
      } else if (element === "ice") {
        p.position.set(
          Math.cos(angle) * 0.92 * scale,
          (0.55 + Math.sin(elapsed * 1.8 + i * 1.5) * 0.18) * scale,
          Math.sin(angle) * 0.92 * scale,
        );
        p.rotation.y = elapsed * 1.6 + i;
      } else if (element === "acid") {
        const rx = Math.cos(i * 2.4 + this.phase) * 0.34 * scale;
        const rz = Math.sin(i * 2.4 + this.phase) * 0.34 * scale;
        p.position.set(rx, (0.68 + t * 0.72) * scale, rz);
        const pop = Math.sin(t * Math.PI);
        p.scale.setScalar((0.45 + pop * 0.75) * scale);
        p.material.opacity = pop * 0.85;
      } else {
        p.position.set(
          Math.cos(angle) * 0.9 * scale,
          (0.68 + Math.sin(elapsed * 2.2 + i) * 0.26) * scale,
          Math.sin(angle) * 0.9 * scale,
        );
        p.material.opacity = 0.45 + 0.4 * Math.sin(elapsed * 3.5 + i * 1.7);
      }
    }
  }

  private makeFace(): void {
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x16221e });
    const glintMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    for (const x of [-0.145, 0.145]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), eyeMat);
      eye.position.set(x, 0.04, 0.08);
      eye.scale.set(0.88, 1.16, 0.65);
      eye.renderOrder = 3;
      this.face.add(eye);
      this.eyes.push(eye);

      const glint = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), glintMat);
      glint.position.set(x - 0.015, 0.066, 0.12);
      glint.renderOrder = 4;
      this.face.add(glint);
    }
    this.mouth.position.set(0, -0.055, 0.05);
    this.mouth.rotation.z = Math.PI;
    this.mouth.renderOrder = 3;
    this.face.add(this.mouth);
  }

  private setConsistencyScale(consistency: SlimeState["consistency"]): void {
    if (consistency === "shield") this.baseScale.set(1.1, 0.88, 1.06);
    else if (consistency === "slippery") this.baseScale.set(1, 0.92, 1);
    else this.baseScale.set(1.0, 0.92, 1.0);
  }

  private buildAccessory(slime: SlimeState): void {
    while (this.accessory.children.length > 0) {
      const c = this.accessory.children[0];
      this.accessory.remove(c);
      disposeObj(c);
    }
    if (slime.consistency === "shield" && slime.element !== "ice") {
      const plate = new THREE.Mesh(
        new THREE.SphereGeometry(0.45, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.44),
        new THREE.MeshPhysicalMaterial({
          color: slime.element === "magma" ? 0x3b2218 : 0xd4a442,
          roughness: 0.3,
          clearcoat: 0.9,
          emissive: slime.element === "magma" ? 0xff4511 : 0x000000,
          emissiveIntensity: slime.element === "magma" ? 0.38 : 0,
        }),
      );
      plate.position.set(0, 0.48, -0.04);
      plate.scale.set(1.14, 0.72, 1.12);
      plate.renderOrder = 3;
      this.accessory.add(plate);
    }
    if (slime.element === "fire" || slime.element === "magma") {
      // Soft rounded flame droplet tuft instead of a pointy party hat!
      const outerFlame = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 12, 10),
        new THREE.MeshBasicMaterial({ color: 0xff8a22, transparent: true, opacity: 0.9 }),
      );
      outerFlame.position.set(0, 0.96, -0.02);
      outerFlame.scale.set(0.85, 1.45, 0.85);
      this.accessory.add(outerFlame);

      const innerFlame = new THREE.Mesh(
        new THREE.SphereGeometry(0.1, 10, 8),
        new THREE.MeshBasicMaterial({ color: 0xffe466 }),
      );
      innerFlame.position.set(0, 0.94, 0);
      innerFlame.scale.set(0.75, 1.3, 0.75);
      this.accessory.add(innerFlame);
    }
  }
}

function createBodyGeometry(element: SlimeState["element"]): THREE.BufferGeometry {
  let geometry: THREE.BufferGeometry;
  if (element === "ice") {
    geometry = new THREE.BoxGeometry(0.82, 0.74, 0.82, 8, 8, 8);
    const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i += 1) {
      v.fromBufferAttribute(pos, i);
      const s = v.clone().normalize().multiplyScalar(0.56);
      v.lerp(s, 0.42);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
  } else {
    geometry = new THREE.SphereGeometry(0.56, 24, 18);
  }

  geometry.computeVertexNormals();
  return geometry;
}

function getEmissive(element: SlimeState["element"]): number {
  switch (element) {
    case "fire": return 0.58;
    case "magma": return 0.68;
    case "glow": return 0.52;
    case "flash": return 0.62;
    case "acid": return 0.38;
    case "ice": return 0.2;
    default: return 0.14;
  }
}

function seedFromId(id: string): number {
  let s = 0;
  for (const ch of id) s = (s * 31 + ch.charCodeAt(0)) % 997;
  return (s / 997) * Math.PI * 2;
}

function disposeObj(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) mat?.dispose();
  });
}
