import * as THREE from "three";
import {
  BIOME_ZONES,
  DOME_SAFE_RADIUS,
  FOG_COLS,
  FOG_ROWS,
  isInRiver,
  getRiverCenterX,
  MEADOW_TREE_CROWN_RADIUS,
  MEADOW_TREES,
  RIVER_HALF_WIDTH,
  WORLD_CONTENT_SCALE,
  WORLD_X_LIMIT,
  WORLD_Y_LIMIT,
} from "../../game/gameConfig";
import type { GameState } from "../../game/model";

const TRANSPARENT_FOG_OPACITY = 0.58;

const PATCH_COLORS = {
  scorch: 0x3b180e,
  frost: 0xc2f2ff,
  "acid-pool": 0x9cf525,
  steam: 0xeaf6ff,
  "glow-spore": 0x3ef5ba,
} as const;

export class OpenWorld {
  private readonly root = new THREE.Group();
  private readonly fogCanvas: HTMLCanvasElement;
  private readonly fogCtx: CanvasRenderingContext2D;
  private readonly fogTex: THREE.CanvasTexture;
  private readonly fogMaterial: THREE.MeshBasicMaterial;
  private lastExploredCount = -1;
  private foliageBuilt = false;

  private readonly domeMeshes = new Map<string, { built: THREE.Group; site: THREE.Group }>();
  private readonly safeZoneMarkers = new Map<string, THREE.Group>();
  private readonly settlementMarkers = new Map<string, THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>>();
  private readonly cliffMeshes = new Map<string, THREE.Group>();
  private readonly barrierMeshes = new Map<string, THREE.Group>();
  private readonly foodMeshes = new Map<string, THREE.Group>();
  private readonly veinMeshes = new Map<string, THREE.Group>();
  private readonly patchGroup = new THREE.Group();
  private readonly patchPool: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly burstGroup = new THREE.Group();
  private readonly burstPool: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly lavaPools: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly waterStreaks: THREE.Mesh[] = [];

  constructor(scene: THREE.Scene) {
    this.root.name = "open-world";
    this.buildGroundAndBiomes();
    this.buildRiver();
    const landmarkStart = this.root.children.length;
    this.buildBiomeLandmarks();
    for (const landmark of this.root.children.slice(landmarkStart)) {
      landmark.position.multiplyScalar(WORLD_CONTENT_SCALE);
      landmark.scale.multiplyScalar(WORLD_CONTENT_SCALE);
    }

    // Pools for dynamic elemental ground patches & reaction bursts
    for (let i = 0; i < 110; i += 1) {
      const mesh = new THREE.Mesh(
        createOrganicDisk(1, 800 + i),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = 0.012;
      mesh.visible = false;
      this.patchGroup.add(mesh);
      this.patchPool.push(mesh);
    }
    this.root.add(this.patchGroup);

    const burstGeo = new THREE.RingGeometry(0.6, 1.0, 28);
    for (let i = 0; i < 32; i += 1) {
      const mesh = new THREE.Mesh(
        burstGeo,
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = 0.09;
      mesh.visible = false;
      this.burstGroup.add(mesh);
      this.burstPool.push(mesh);
    }
    this.root.add(this.burstGroup);

    // Smooth Fog of War canvas texture!
    this.fogCanvas = document.createElement("canvas");
    this.fogCanvas.width = FOG_COLS * 2;
    this.fogCanvas.height = FOG_ROWS * 2;
    const ctx = this.fogCanvas.getContext("2d");
    if (!ctx) throw new Error("No se pudo crear la capa de niebla.");
    this.fogCtx = ctx;
    this.fogTex = new THREE.CanvasTexture(this.fogCanvas);
    this.fogTex.colorSpace = THREE.SRGBColorSpace;
    this.fogMaterial = new THREE.MeshBasicMaterial({
      map: this.fogTex,
      transparent: true,
      opacity: TRANSPARENT_FOG_OPACITY,
      depthWrite: false,
      depthTest: false,
    });
    const fogMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_X_LIMIT * 2 + 4, WORLD_Y_LIMIT * 2 + 4),
      this.fogMaterial,
    );
    fogMesh.rotation.x = -Math.PI / 2;
    fogMesh.position.y = 0.12;
    fogMesh.renderOrder = 100;
    this.root.add(fogMesh);

    scene.add(this.root);
  }

  setFogOfWarEnabled(enabled: boolean): void {
    this.fogMaterial.opacity = enabled ? 1 : TRANSPARENT_FOG_OPACITY;
  }

  update(state: GameState, elapsed: number): void {
    if (!this.foliageBuilt) {
      this.buildBiomeFoliage(state);
      this.foliageBuilt = true;
    }
    // Update fog of war texture only when newly revealed
    if (this.lastExploredCount !== state.exploredCount) {
      this.lastExploredCount = state.exploredCount;
      this.redrawFog(state.explored);
    }

    // Animate water streaks
    for (let i = 0; i < this.waterStreaks.length; i += 1) {
      const s = this.waterStreaks[i];
      s.position.z += 0.09;
      if (s.position.z > WORLD_Y_LIMIT) s.position.z = -WORLD_Y_LIMIT;
      s.position.x = getRiverCenterX(s.position.z) + Math.sin(i * 2.3) * 1.1;
    }

    // Pulse lava pools
    for (let i = 0; i < this.lavaPools.length; i += 1) {
      const p = this.lavaPools[i];
      p.material.color.setHSL(0.05 + Math.sin(elapsed * 2 + i) * 0.015, 0.96, 0.5 + Math.sin(elapsed * 2.4 + i) * 0.08);
    }

    // Sync Biocúpolas (built vs unbuilt expansion sites)
    for (const dome of state.domes) {
      let entry = this.domeMeshes.get(dome.id);
      if (!entry) {
        entry = this.createDomeVisual(dome.x, dome.y, dome.radius);
        this.domeMeshes.set(dome.id, entry);
      }
      entry.built.visible = dome.built;
      entry.site.visible = !dome.built;
      if (!dome.built) {
        entry.site.rotation.y = elapsed * 0.35;
      }

      let safeZone = this.safeZoneMarkers.get(dome.id);
      if (!safeZone) {
        safeZone = this.createSafeZoneMarker(dome.x, dome.y);
        this.safeZoneMarkers.set(dome.id, safeZone);
      }
      safeZone.visible = dome.built;

      let marker = this.settlementMarkers.get(dome.id);
      if (!marker) {
        marker = this.createSettlementMarker(dome.x, dome.y, dome.radius);
        this.settlementMarkers.set(dome.id, marker);
      }
      marker.visible = dome.built && dome.biomeId !== "meadow" && state.establishedBiomes.includes(dome.biomeId);
      if (marker.visible) marker.material.opacity = 0.3 + Math.sin(elapsed * 1.8) * 0.08;
    }

    // Sync continuous canyon ridge cliffs (exact match to simulation collision segments!)
    for (const c of state.cliffs) {
      if (this.cliffMeshes.has(c.id)) continue;
      const g = this.createCliffVisual(c.ax, c.ay, c.bx, c.by, c.thickness);
      this.cliffMeshes.set(c.id, g);
    }

    // Sync physical elemental barriers (ice wall / rock barricade)
    for (const b of state.barriers) {
      let mesh = this.barrierMeshes.get(b.id);
      if (!mesh) {
        mesh = this.createBarrierVisual(b.x, b.y, b.radius, b.kind);
        this.barrierMeshes.set(b.id, mesh);
      }
      mesh.visible = !b.cleared;
      const scale = 0.4 + b.integrity * 0.6;
      mesh.scale.set(scale, scale, scale);
    }

    // Sync natural food groves
    for (const node of state.foodNodes) {
      let mesh = this.foodMeshes.get(node.id);
      if (!mesh) {
        mesh = this.createFoodVisual(node.x, node.y, node.kind);
        this.foodMeshes.set(node.id, mesh);
      }
      const ratio = Math.max(0.22, node.amount / node.maxAmount);
      mesh.scale.setScalar(ratio);
    }

    // Sync mineral veins
    for (const vein of state.mineralVeins) {
      let mesh = this.veinMeshes.get(vein.id);
      if (!mesh) {
        mesh = this.createVeinVisual(vein.x, vein.y, vein.id);
        this.veinMeshes.set(vein.id, mesh);
      }
      mesh.visible = !vein.depleted;
      const ratio = Math.max(0.2, vein.amount / vein.maxAmount);
      mesh.scale.set(ratio, ratio, ratio);
    }

    // Sync real elemental ground patches (scorch, frost, acid-pool, steam, glow-spore)
    for (let i = 0; i < this.patchPool.length; i += 1) {
      const m = this.patchPool[i];
      const p = state.patches[i];
      if (!p) {
        m.visible = false;
        continue;
      }
      m.visible = true;
      m.position.set(p.x, p.type === "steam" ? 0.55 + (1 - p.intensity) * 1.4 : 0.015, p.y);
      m.scale.setScalar(p.radius * (p.type === "steam" ? 1.15 + (1 - p.intensity) * 0.5 : 1));
      m.material.color.setHex(PATCH_COLORS[p.type]);
      m.material.opacity = p.intensity * (
        p.type === "scorch" ? 0.34 : p.type === "frost" ? 0.72 : p.type === "steam" ? 0.42 : 0.58
      );
    }

    // Sync reaction burst rings
    for (let i = 0; i < this.burstPool.length; i += 1) {
      const m = this.burstPool[i];
      const b = state.bursts[i];
      if (!b) {
        m.visible = false;
        continue;
      }
      const prog = 1 - b.timeRemaining / b.duration;
      m.visible = true;
      m.position.set(b.x, b.kind === "steam" ? 0.6 + prog * 1.2 : 0.08, b.y);
      const burstSpread = b.kind === "splash"
        ? 1.2 + b.intensity * 1.8
        : b.kind === "order" ? 1.8 : b.kind === "divide" ? 2.2 : 3.2;
      m.scale.setScalar(0.5 + prog * burstSpread);
      m.material.color.setHex(b.color);
      m.material.opacity = (1 - prog) * 0.85 * b.intensity;
    }
  }

  private redrawFog(explored: Uint8Array): void {
    const w = this.fogCanvas.width;
    const h = this.fogCanvas.height;
    this.fogCtx.clearRect(0, 0, w, h);
    this.fogCtx.fillStyle = "rgba(7, 13, 17, 1)";
    this.fogCtx.fillRect(0, 0, w, h);

    // Cut soft glowing holes where explored
    this.fogCtx.globalCompositeOperation = "destination-out";
    for (let r = 0; r < FOG_ROWS; r += 1) {
      for (let c = 0; c < FOG_COLS; c += 1) {
        if (explored[r * FOG_COLS + c] === 0) continue;
        const cx = (c + 0.5) * 2;
        const cy = (r + 0.5) * 2;
        const g = this.fogCtx.createRadialGradient(cx, cy, 0.4, cx, cy, 3.2);
        g.addColorStop(0, "rgba(0,0,0,1)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        this.fogCtx.fillStyle = g;
        this.fogCtx.beginPath();
        this.fogCtx.arc(cx, cy, 3.2, 0, Math.PI * 2);
        this.fogCtx.fill();
      }
    }
    this.fogCtx.globalCompositeOperation = "source-over";
    this.fogTex.needsUpdate = true;
  }

  private createGroundTexture(seed: number): THREE.CanvasTexture {
    const canvas = document.createElement("canvas");
    const detailCanvas = document.createElement("canvas");
    const size = 128;
    const detailSize = 32;
    canvas.width = size;
    canvas.height = size;
    detailCanvas.width = detailSize;
    detailCanvas.height = detailSize;
    const ctx = canvas.getContext("2d");
    const detailCtx = detailCanvas.getContext("2d");
    if (!ctx || !detailCtx) throw new Error("No se pudo crear la textura del terreno.");

    let value = seed >>> 0;
    const random = (): number => {
      value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
      return value / 0xffffffff;
    };
    for (let y = 0; y < detailSize; y += 1) {
      for (let x = 0; x < detailSize; x += 1) {
        const shade = Math.floor(228 + random() * 20);
        detailCtx.fillStyle = `rgb(${shade}, ${shade}, ${shade})`;
        detailCtx.fillRect(x, y, 1, 1);
      }
    }
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(detailCanvas, 0, 0, size, size);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(6, 6);
    return texture;
  }

  private buildBiomeFoliage(state: GameState): void {
    const geometry = new THREE.ConeGeometry(0.075, 0.38, 4);
    const dummy = new THREE.Object3D();
    for (const biome of BIOME_ZONES) {
      const color = new THREE.Color(biome.groundColor).lerp(new THREE.Color(biome.color), 0.32);
      const foliage = new THREE.InstancedMesh(
        geometry,
        new THREE.MeshStandardMaterial({ color, roughness: 0.95 }),
        180,
      );
      foliage.name = `foliage-${biome.id}`;
      foliage.castShadow = false;
      foliage.receiveShadow = true;
      const random = randomGenerator(seedFromText(biome.id) + 71);
      let placed = 0;
      let attempts = 0;

      while (placed < foliage.instanceMatrix.count && attempts < 1200) {
        attempts += 1;
        const angle = random() * Math.PI * 2;
        const radius = Math.sqrt(random()) * biome.radius * 0.94;
        const x = biome.x + Math.cos(angle) * radius;
        const z = biome.y + Math.sin(angle) * radius;
        if (isInRiver(x, z)) continue;
        if (state.domes.some((dome) => Math.hypot(x - dome.x, z - dome.y) < dome.radius + 3.5)) continue;
        if (state.foodNodes.some((food) => Math.hypot(x - food.x, z - food.y) < 2.2)) continue;
        if (state.mineralVeins.some((vein) => Math.hypot(x - vein.x, z - vein.y) < 2.6)) continue;
        if (state.slimes.some((slime) => Math.hypot(x - slime.x, z - slime.y) < 2.0)) continue;

        dummy.position.set(x, 0.16, z);
        dummy.rotation.set(0, random() * Math.PI * 2, 0);
        dummy.scale.setScalar(0.55 + random() * 1.15);
        dummy.updateMatrix();
        foliage.setMatrixAt(placed, dummy.matrix);
        placed += 1;
      }

      foliage.count = placed;
      foliage.instanceMatrix.needsUpdate = true;
      this.root.add(foliage);
    }
  }

  private buildGroundAndBiomes(): void {
    // Wide world terrain base
    const base = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_X_LIMIT * 2 + 10, WORLD_Y_LIMIT * 2 + 10),
      new THREE.MeshStandardMaterial({ color: 0x354a36, map: this.createGroundTexture(347), roughness: 0.96 }),
    );
    base.rotation.x = -Math.PI / 2;
    base.position.y = -0.14;
    base.receiveShadow = true;
    this.root.add(base);

    // Soft overlapping biome floor disks
    for (const biome of BIOME_ZONES) {
      const disk = new THREE.Mesh(
        new THREE.CircleGeometry(biome.radius, 40),
        new THREE.MeshStandardMaterial({
          color: biome.groundColor,
          map: this.createGroundTexture(seedFromText(biome.id)),
          roughness: 0.95,
        }),
      );
      disk.rotation.x = -Math.PI / 2;
      disk.position.set(biome.x, -0.09, biome.y);
      disk.receiveShadow = true;
      this.root.add(disk);
    }

    // Scattered natural boulders & trees across the meadow for scale & beauty
    const treeMat = new THREE.MeshStandardMaterial({ color: 0x3d6340, roughness: 0.92 });
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4230, roughness: 0.96 });
    for (const { x, y } of MEADOW_TREES) {
      const tree = new THREE.Group();
      tree.position.set(x, 0, y);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 1.4, 7), trunkMat);
      trunk.position.y = 0.7;
      tree.add(trunk);
      const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(MEADOW_TREE_CROWN_RADIUS, 1), treeMat);
      crown.position.y = 1.9;
      crown.castShadow = true;
      tree.add(crown);
      this.root.add(tree);
    }
  }

  private buildRiver(): void {
    const segs = 68;
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= segs; i += 1) {
      const z = -WORLD_Y_LIMIT - 2 + ((WORLD_Y_LIMIT * 2 + 4) * i) / segs;
      const cx = getRiverCenterX(z);
      pos.push(cx - RIVER_HALF_WIDTH, -0.04, z, cx + RIVER_HALF_WIDTH, -0.04, z);
      if (i < segs) {
        const k = i * 2;
        idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const river = new THREE.Mesh(
      geo,
      new THREE.MeshPhysicalMaterial({
        color: 0x268cb8,
        roughness: 0.14,
        clearcoat: 1,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
      }),
    );
    this.root.add(river);

    const streakGeo = new THREE.PlaneGeometry(0.2, 1.6);
    const streakMat = new THREE.MeshBasicMaterial({ color: 0xcff6ff, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
    for (let i = 0; i < 36; i += 1) {
      const m = new THREE.Mesh(streakGeo, streakMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(0, -0.01, -WORLD_Y_LIMIT + (i * WORLD_Y_LIMIT * 2) / 36);
      this.root.add(m);
      this.waterStreaks.push(m);
    }
  }

  private buildBiomeLandmarks(): void {
    // Volcanic caldera spires & lava pools
    const basaltMat = new THREE.MeshStandardMaterial({ color: 0x3b2a26, roughness: 0.95 });
    for (const [x, z, r, h] of [[-56, -26, 4.2, 8.2], [-60, -16, 3.6, 7.0], [-48, -32, 3.8, 7.6], [-38, -28, 2.8, 5.4]]) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(r, h, 6), basaltMat);
      c.position.set(x, h * 0.42, z);
      c.castShadow = true;
      this.root.add(c);
    }
    for (const [index, [x, z, r]] of [[-72, -18, 2.0], [-54, -36, 1.8], [-74, -42, 1.6]].entries()) {
      const pool = new THREE.Group();
      pool.position.set(x, 0, z);
      const crust = new THREE.Mesh(
        createOrganicDisk(r * 1.38, 410 + index),
        new THREE.MeshStandardMaterial({ color: 0x2b201b, roughness: 0.96 }),
      );
      crust.rotation.x = -Math.PI / 2;
      crust.position.y = -0.018;
      pool.add(crust);

      const lava = new THREE.Mesh(
        createOrganicDisk(r, 510 + index),
        new THREE.MeshBasicMaterial({ color: 0xff541f, transparent: true, opacity: 0.82, depthWrite: false }),
      );
      lava.rotation.x = -Math.PI / 2;
      lava.position.y = 0.008;
      pool.add(lava);

      const hotCenter = new THREE.Mesh(
        createOrganicDisk(r * 0.46, 610 + index),
        new THREE.MeshBasicMaterial({ color: 0xffcb58, transparent: true, opacity: 0.42, depthWrite: false }),
      );
      hotCenter.rotation.x = -Math.PI / 2;
      hotCenter.position.y = 0.022;
      pool.add(hotCenter);
      this.root.add(pool);
      this.lavaPools.push(lava);
    }
    const lavaLight = new THREE.PointLight(0xff6b22, 18, 38);
    lavaLight.position.set(-70, 5.5, -32);
    this.root.add(lavaLight);

    // Frost glacier spires
    const iceMat = new THREE.MeshPhysicalMaterial({ color: 0x90e8ff, roughness: 0.12, clearcoat: 1, transparent: true, opacity: 0.85 });
    for (const [x, z, r, h] of [[56, -32, 2.8, 8.5], [60, -20, 2.4, 6.8], [46, -34, 2.6, 7.4], [36, -28, 2.2, 5.8]]) {
      const spire = new THREE.Mesh(new THREE.OctahedronGeometry(r, 0), iceMat);
      spire.position.set(x, h * 0.45, z);
      spire.scale.set(0.68, h / (r * 1.3), 0.68);
      spire.castShadow = true;
      this.root.add(spire);
    }

    // Bioluminescent cave mushrooms
    const glowColors = [0x3ef5b8, 0x3ec8ff, 0xb070ff];
    for (const [i, [x, z, s]] of [[52, 30, 2.4], [48, 20, 1.8], [36, 32, 2.2], [58, 22, 2.0], [38, 18, 1.6]].entries()) {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      const col = glowColors[i % glowColors.length];
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, 0.8, 8), new THREE.MeshStandardMaterial({ color: 0x9adbc8 }));
      stem.position.y = 0.4;
      g.add(stem);
      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(0.55, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
        new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.9 }),
      );
      cap.position.y = 0.8;
      cap.scale.y = 0.7;
      g.add(cap);
      g.scale.setScalar(s);
      this.root.add(g);
    }
    const caveLight = new THREE.PointLight(0x36f5c2, 16, 36);
    caveLight.position.set(44, 4.5, 26);
    this.root.add(caveLight);

    // Acid swamp pools
    for (const [x, z, r] of [[-42, 28, 3.8], [-36, 32, 2.8], [-48, 24, 2.6]]) {
      const p = new THREE.Mesh(new THREE.CircleGeometry(r, 20), new THREE.MeshBasicMaterial({ color: 0x92e628, transparent: true, opacity: 0.72 }));
      p.rotation.x = -Math.PI / 2;
      p.position.set(x, -0.02, z);
      this.root.add(p);
    }
  }

  private createDomeVisual(x: number, z: number, r: number): { built: THREE.Group; site: THREE.Group } {
    const built = new THREE.Group();
    built.position.set(x, 0, z);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(r, r + 0.3, 0.4, 24), new THREE.MeshStandardMaterial({ color: 0x5d574c, roughness: 0.9 }));
    base.position.y = 0.1;
    built.add(base);
    const habitat = new THREE.Group();
    habitat.name = "dome-habitat";
    const pool = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.28, r * 0.34, 0.1, 24),
      new THREE.MeshStandardMaterial({ color: 0x54b8b0, emissive: 0x123f3b, emissiveIntensity: 0.35, roughness: 0.28, metalness: 0.12 }),
    );
    pool.position.y = 0.36;
    habitat.add(pool);

    const soilMat = new THREE.MeshStandardMaterial({ color: 0x55452f, roughness: 0.95 });
    const stemMat = new THREE.MeshStandardMaterial({ color: 0x557c45, roughness: 0.85 });
    const bloomMat = new THREE.MeshStandardMaterial({ color: 0xc3ee83, emissive: 0x4f982e, emissiveIntensity: 0.3, roughness: 0.4 });
    const planterRadius = r * 0.64;
    for (let i = 0; i < 3; i += 1) {
      const angle = (i / 3) * Math.PI * 2;
      const x = Math.cos(angle) * planterRadius;
      const z = Math.sin(angle) * planterRadius;
      const planter = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.18, r * 0.21, 0.18, 12), soilMat);
      planter.position.set(x, 0.38, z);
      habitat.add(planter);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 0.62, 6), stemMat);
      stem.position.set(x, 0.75, z);
      habitat.add(stem);
      const bloom = new THREE.Mesh(new THREE.IcosahedronGeometry(r * 0.11, 1), bloomMat);
      bloom.position.set(x, 1.15, z);
      bloom.scale.y = 0.72;
      habitat.add(bloom);
    }

    const seedCore = new THREE.Mesh(
      new THREE.IcosahedronGeometry(r * 0.18, 1),
      new THREE.MeshStandardMaterial({ color: 0xbaf28e, emissive: 0x5bbd47, emissiveIntensity: 0.7, roughness: 0.3 }),
    );
    seedCore.position.y = 1.52;
    seedCore.scale.y = 1.35;
    habitat.add(seedCore);
    built.add(habitat);

    const glass = new THREE.Mesh(
      new THREE.SphereGeometry(r * 0.96, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
      new THREE.MeshPhysicalMaterial({ color: 0xbff2ea, transparent: true, opacity: 0.3, roughness: 0.08, clearcoat: 1, side: THREE.DoubleSide }),
    );
    glass.position.y = 0.2;
    built.add(glass);
    const ribMat = new THREE.MeshStandardMaterial({ color: 0x7c5035, roughness: 0.7, metalness: 0.45 });
    for (let i = 0; i < 4; i += 1) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(r * 0.96, 0.06, 6, 28, Math.PI), ribMat);
      rib.position.y = 0.2;
      rib.rotation.y = (i / 4) * Math.PI;
      built.add(rib);
    }
    const warm = new THREE.PointLight(0xffe09c, 6, 14);
    warm.position.set(0, 2.0, 0);
    built.add(warm);

    const site = new THREE.Group();
    site.position.set(x, 0.06, z);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(r * 0.85, r, 32),
      new THREE.MeshBasicMaterial({ color: 0xf5d46e, transparent: true, opacity: 0.65, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    site.add(ring);

    this.root.add(built);
    this.root.add(site);
    return { built, site };
  }

  private createSafeZoneMarker(x: number, z: number): THREE.Group {
    const marker = new THREE.Group();
    marker.position.set(x, 0.025, z);
    const area = new THREE.Mesh(
      new THREE.CircleGeometry(DOME_SAFE_RADIUS, 64),
      new THREE.MeshBasicMaterial({ color: 0x6cf0b8, transparent: true, opacity: 0.045, side: THREE.DoubleSide, depthWrite: false }),
    );
    area.rotation.x = -Math.PI / 2;
    marker.add(area);
    const boundary = new THREE.Mesh(
      new THREE.RingGeometry(DOME_SAFE_RADIUS - 0.16, DOME_SAFE_RADIUS, 64),
      new THREE.MeshBasicMaterial({ color: 0x6cf0b8, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false }),
    );
    boundary.rotation.x = -Math.PI / 2;
    marker.add(boundary);
    marker.renderOrder = 1;
    marker.visible = false;
    this.root.add(marker);
    return marker;
  }

  private createSettlementMarker(x: number, z: number, r: number): THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> {
    const marker = new THREE.Mesh(
      new THREE.RingGeometry(r * 1.18, r * 1.42, 48),
      new THREE.MeshBasicMaterial({ color: 0x6cf0b8, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false }),
    );
    marker.rotation.x = -Math.PI / 2;
    marker.position.set(x, 0.045, z);
    marker.renderOrder = 2;
    marker.visible = false;
    this.root.add(marker);
    return marker;
  }

  private createCliffVisual(ax: number, az: number, bx: number, bz: number, thickness: number): THREE.Group {
    const g = new THREE.Group();
    const len = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(4, Math.ceil(len / 2.2));
    const mat = new THREE.MeshStandardMaterial({ color: 0x3b3d42, roughness: 0.96 });
    const mossMat = new THREE.MeshStandardMaterial({ color: 0x4b5c49, roughness: 0.95 });
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      const h = 2.6 + Math.sin(i * 1.9 + ax) * 0.7;
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(thickness * 1.05, 0), mat);
      rock.position.set(x, h * 0.38, z);
      rock.scale.set(1.25, h / 2.0, 1.25);
      rock.rotation.set(i * 0.2, i * 0.7, 0);
      rock.castShadow = true;
      rock.receiveShadow = true;
      g.add(rock);
      if (i % 2 === 0) {
        const cap = new THREE.Mesh(new THREE.SphereGeometry(thickness * 0.65, 8, 6), mossMat);
        cap.position.set(x, h * 0.78, z);
        cap.scale.set(1.2, 0.3, 1.2);
        g.add(cap);
      }
    }
    this.root.add(g);
    return g;
  }

  private createBarrierVisual(x: number, z: number, r: number, kind: "ice-wall" | "rock-wall"): THREE.Group {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const isIce = kind === "ice-wall";
    const mat = new THREE.MeshPhysicalMaterial({
      color: isIce ? 0x8be8ff : 0x5c524a,
      emissive: isIce ? 0x2688aa : 0x000000,
      emissiveIntensity: isIce ? 0.25 : 0,
      roughness: isIce ? 0.14 : 0.94,
      clearcoat: isIce ? 1 : 0.1,
      transparent: isIce,
      opacity: isIce ? 0.88 : 1,
    });
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      const block = new THREE.Mesh(
        isIce ? new THREE.OctahedronGeometry(r * 0.48, 0) : new THREE.DodecahedronGeometry(r * 0.46, 0),
        mat,
      );
      block.position.set(Math.cos(a) * r * 0.42, 0.95 + (i % 2) * 0.45, Math.sin(a) * r * 0.42);
      block.scale.set(0.9, isIce ? 1.55 : 1.05, 0.9);
      block.castShadow = true;
      g.add(block);
    }
    this.root.add(g);
    return g;
  }

  private createFoodVisual(x: number, z: number, kind: "nectar" | "protein-mushroom"): THREE.Group {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const color = kind === "nectar" ? 0xffcb47 : 0x7cf078;
    const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.4 });
    for (let i = 0; i < 4; i += 1) {
      const a = (i / 4) * Math.PI * 2;
      const berry = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 10), mat);
      berry.position.set(Math.cos(a) * 0.45, 0.38, Math.sin(a) * 0.45);
      g.add(berry);
    }
    this.root.add(g);
    return g;
  }

  private createVeinVisual(x: number, z: number, id: string): THREE.Group {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const color = id.includes("2") ? 0xcdf042 : id.includes("3") ? 0xff7b42 : id.includes("4") ? 0x9cf0ff : 0xf0d662;
    const mat = new THREE.MeshPhysicalMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.2, clearcoat: 0.9 });
    for (let i = 0; i < 4; i += 1) {
      const a = (i / 4) * Math.PI * 2;
      const c = new THREE.Mesh(new THREE.OctahedronGeometry(0.52, 0), mat);
      c.position.set(Math.cos(a) * 0.4, 0.55 + (i % 2) * 0.25, Math.sin(a) * 0.4);
      c.scale.set(0.7, 1.5, 0.7);
      c.castShadow = true;
      g.add(c);
    }
    this.root.add(g);
    return g;
  }
}

function seedFromText(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function randomGenerator(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 0xffffffff;
  };
}

function createOrganicDisk(radius: number, seed: number): THREE.ShapeGeometry {
  const shape = new THREE.Shape();
  const random = randomGenerator(seed);
  const segments = 36;
  for (let i = 0; i < segments; i += 1) {
    const angle = (i / segments) * Math.PI * 2;
    const edge = radius * (0.82 + random() * 0.18);
    const x = Math.cos(angle) * edge;
    const y = Math.sin(angle) * edge;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape, 1);
}
