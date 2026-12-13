import {
  BIOME_ZONES,
  DOME_BUILD_CREW_RADIUS,
  DOME_BUILD_CREW_SIZE,
  DOME_SAFE_RADIUS,
  ELEMENT_LABELS,
  RECRUITMENT_BAIT_CALM_SECONDS,
  SLIME_CRITICAL_ENERGY,
  worldToFogIndex,
} from "./gameConfig";
import type { GameState, WorldPoint } from "./model";
import { getBiomeSettlementStatuses } from "./restoration";
import { getFieldResearchStatus } from "./research";

export type CampaignObjectiveStage = "retreat" | "mine" | "deliver" | "explore-biome" | "recruit" | "stage-team" | "build" | "escort" | "sustain" | "hybridize" | "complete";

export interface CampaignObjective {
  stage: CampaignObjectiveStage;
  title: string;
  guidance: string;
  current: number;
  target: number;
  progressLabel: string;
  targetPoint: WorldPoint | null;
  targetLabel: string;
}

export function getCampaignObjective(state: GameState): CampaignObjective {
  const stranded = state.slimes.filter((slime) =>
    slime.faction === "colony" &&
    slime.order !== "return-home" &&
    slime.energy < SLIME_CRITICAL_ENERGY &&
    !state.domes.some((dome) =>
      !dome.built &&
      state.minerals >= dome.costMinerals &&
      state.slimes.some((crewMember) =>
        crewMember.faction === "colony" && distance(crewMember, dome) <= DOME_BUILD_CREW_RADIUS,
      ),
    ) &&
    !state.domes.some((dome) => dome.built && distance(slime, dome) <= DOME_SAFE_RADIUS),
  );
  if (stranded.length > 0) {
    const refuge = state.domes
      .filter((dome) => dome.built)
      .sort((a, b) => distance(stranded[0], a) - distance(stranded[0], b))[0];
    if (refuge) {
      const energy = stranded.reduce((total, slime) => total + slime.energy, 0) / stranded.length;
      const crewStatus = stranded
        .map((slime) => `${ELEMENT_LABELS[slime.element]} ${Math.round(slime.energy * 100)}%`)
        .join(" · ");
      return {
        stage: "retreat",
        title: "Retira la expedición antes del agotamiento",
        guidance: `${crewStatus} fuera de zona segura. Pulsa 5 para volver al refugio más cercano y reagruparte.`,
        current: energy,
        target: 1,
        progressLabel: "energía",
        targetPoint: { x: refuge.x, y: refuge.y },
        targetLabel: refuge.name,
      };
    }
  }

  const fieldResearch = getFieldResearchStatus(state);
  const statuses = getBiomeSettlementStatuses(state);
  const nextStatus = statuses
    .filter((status) => {
      const habitat = fieldResearch.habitats.find((candidate) => candidate.biomeId === status.biomeId);
      return !status.established || !habitat?.nativeRecorded;
    })
    .sort((a, b) => distanceToNetwork(state, a.biomeId) - distanceToNetwork(state, b.biomeId))[0];
  if (!nextStatus) {
    if (!fieldResearch.hasHybrid) {
      const pair = state.slimes.filter((slime) => slime.faction === "colony" && slime.selected).slice(0, 2);
      const base = state.domes.find((dome) => dome.built);
      const target = pair.length > 1
        ? { x: (pair[0].x + pair[1].x) / 2, y: (pair[0].y + pair[1].y) / 2 }
        : base ? { x: base.x, y: base.y } : null;
      return {
        stage: "hybridize",
        title: "Cruza dos especies para cerrar el atlas",
        guidance: "Selecciona dos slimes de especies distintas y pulsa 6. La cría hereda rasgos con mutaciones; los padres permanecen en la colonia.",
        current: 0,
        target: 1,
        progressLabel: "híbrido registrado",
        targetPoint: target,
        targetLabel: pair.length > 1 ? "pareja seleccionada" : base?.name ?? "colonia",
      };
    }
    return {
      stage: "complete",
      title: "Atlas de campo completo",
      guidance: "Has registrado las afinidades nativas y creado un linaje híbrido. Sigue explorando en modo libre.",
      current: statuses.length + 1,
      target: statuses.length + 1,
      progressLabel: "investigaciones completadas",
      targetPoint: null,
      targetLabel: "",
    };
  }

  const dome = state.domes.find((candidate) => candidate.biomeId === nextStatus.biomeId);
  const biome = BIOME_ZONES.find((candidate) => candidate.id === nextStatus.biomeId);
  if (!dome || !biome) throw new Error(`No se encontró el puesto de ${nextStatus.biomeId}.`);
  const nativeLabels = biome.nativeElements.map((element) => ELEMENT_LABELS[element]).join(" o ");
  const nativeColony = state.slimes.find((slime) =>
    slime.faction === "colony" && biome.nativeElements.includes(slime.element),
  );
  const observedSpecimenIds = new Set(
    state.speciesRegistry
      .filter((species) => biome.nativeElements.includes(species.element))
      .flatMap((species) => species.specimenIds),
  );
  const explicitWildTarget = state.slimes.find((slime) =>
    slime.id === state.recruitmentTargetId &&
    slime.faction === "wild" &&
    biome.nativeElements.includes(slime.element),
  );
  const wildSlime = explicitWildTarget ?? state.slimes
    .filter((slime) =>
      slime.faction === "wild" &&
      biome.nativeElements.includes(slime.element) &&
      (isExplored(state, slime) || observedSpecimenIds.has(slime.id) || slime.id === state.recruitmentTargetId),
    )
    .sort((a, b) => {
      const aIsActive = a.baitCalmRemaining > 0 || state.slimes.some((slime) =>
        slime.faction === "colony" && slime.order === "seek-slime" && slime.orderTargetId === a.id,
      );
      const bIsActive = b.baitCalmRemaining > 0 || state.slimes.some((slime) =>
        slime.faction === "colony" && slime.order === "seek-slime" && slime.orderTargetId === b.id,
      );
      if (aIsActive !== bIsActive) return aIsActive ? -1 : 1;
      return distance(a, dome) - distance(b, dome);
    })[0];
  const hazard = describeHazard(biome);

  if (!nativeColony && wildSlime) {
    return {
      stage: "recruit",
      title: `Recluta ${ELEMENT_LABELS[wildSlime.element]} para ${nextStatus.name}`,
      guidance: `Haz clic derecho sobre ${wildSlime.label} para aproximarte sin entrar en su alcance. Cuando el scout esté a pocos pasos, pulsa 2 y vuelve a hacer clic derecho sobre su sprite; el néctar calma ${RECRUITMENT_BAIT_CALM_SECONDS} s. Retira con 5 si baja su energía.`,
      current: wildSlime.tameProgress,
      target: 1,
      progressLabel: "confianza",
      targetPoint: { x: wildSlime.x, y: wildSlime.y },
      targetLabel: wildSlime.label,
    };
  }

  if (!dome.built) {
    if (state.minerals < dome.costMinerals) {
      const home = getActiveRefuge(state);
      const carriedMinerals = state.slimes.reduce((total, slime) => total + slime.cargoMinerals, 0);
      if (state.minerals + carriedMinerals >= dome.costMinerals && carriedMinerals > 0) {
        const carriers = state.slimes.filter((slime) => slime.cargoMinerals > 0);
        const carrier = carriers
          .sort((a, b) => distance(a, home) - distance(b, home))[0];
        const refuge = carrier
          ? state.domes.filter((candidate) => candidate.built)
            .sort((a, b) => distance(carrier, a) - distance(carrier, b))[0]
          : home;
        const returning = carriers.length > 0 && carriers.every((slime) => slime.order === "return-home");
        return {
          stage: "deliver",
          title: "Asegura la carga antes de seguir",
          guidance: `${Math.floor(carriedMinerals)} minerales siguen en la expedición y no cuentan para construir. ` +
            `${returning ? "El equipo ya vuelve y los entregará automáticamente." : "Pulsa 5 para volver al refugio"} ` +
            `para financiar ${nextStatus.name}.`,
          current: state.minerals,
          target: dome.costMinerals,
          progressLabel: "minerales entregados",
          targetPoint: refuge ? { x: refuge.x, y: refuge.y } : { x: home.x, y: home.y },
          targetLabel: refuge?.name ?? home.name,
        };
      }
      const vein = state.mineralVeins
        .filter((candidate) => !candidate.depleted)
        .sort((a, b) => distance(a, home) - distance(b, home))[0];
      return {
        stage: "mine",
        title: "Reúne suministros para un nuevo puesto",
        guidance: vein
          ? `${Math.floor(state.minerals)}/${dome.costMinerals} entregados · ${Math.floor(carriedMinerals)} en carga. Envía un recolector a ${vein.name}; la veta se agota, así que planifica el regreso.`
          : `Reúne ${dome.costMinerals - Math.floor(state.minerals)} minerales más en cualquier veta accesible.`,
        current: Math.min(state.minerals + carriedMinerals, dome.costMinerals),
        target: dome.costMinerals,
        progressLabel: "minerales",
        targetPoint: vein ? { x: vein.x, y: vein.y } : null,
        targetLabel: vein?.name ?? "veta mineral",
      };
    }

    if (!isSiteDiscovered(state, dome)) {
      const teamHint = nativeColony
        ? `Selecciona a ${nativeColony.label} y añade un explorador con Mayús+clic.`
        : "Busca una criatura nativa en el hábitat.";
      const needsIceBreaker = nextStatus.biomeId === "frost" &&
        state.barriers.some((barrier) => barrier.kind === "ice-wall" && !barrier.cleared);
      const passageHint = needsIceBreaker
        ? state.slimes.some((slime) => slime.faction === "colony" && (slime.element === "fire" || slime.element === "magma"))
          ? "El Muro de Hielo solo cede a Fuego/Magma; añade uno a la cuadrilla con Mayús+clic."
          : "Recluta Fuego/Magma primero: solo ellos derriten el Muro de Hielo."
        : "Una cuadrilla puede erosionar el derrumbe lentamente.";
      const partyHint = state.slimes.filter((slime) => slime.faction === "colony" && slime.selected).length < 2
        ? "Pulsa Reunir para enviar a dos colonos antes de cruzar."
        : "Envía junta a la cuadrilla y vigila su energía.";
      return {
        stage: "explore-biome",
        title: `Explora un hábitat: ${nextStatus.name}`,
        guidance: `${hazard} ${teamHint} ${partyHint} ${passageHint} Usa 5 para retirarte antes del agotamiento.`,
        current: 0,
        target: 1,
        progressLabel: "plaza descubierta",
        targetPoint: { x: dome.x, y: dome.y },
        targetLabel: dome.name,
      };
    }

    if (!nativeColony) {
      return {
        stage: wildSlime ? "recruit" : "explore-biome",
        title: wildSlime ? `Recluta un slime de ${nativeLabels}` : `Busca afinidades: ${nativeLabels}`,
        guidance: wildSlime
          ? `Haz clic derecho sobre ${wildSlime.label} para acercarte; al tenerlo a pocos pasos, pulsa 2 y haz clic derecho de nuevo. Confianza: ${Math.round(wildSlime.tameProgress * 100)}%.`
          : `Busca criaturas de afinidad ${nativeLabels} en el hábitat. ${hazard}`,
        current: wildSlime?.tameProgress ?? 0,
        target: 1,
        progressLabel: "confianza",
        targetPoint: wildSlime ? { x: wildSlime.x, y: wildSlime.y } : { x: dome.x, y: dome.y },
        targetLabel: wildSlime?.label ?? nextStatus.name,
      };
    }

    const localCrew = state.slimes.filter((slime) =>
      slime.faction === "colony" && Math.hypot(slime.x - dome.x, slime.y - dome.y) <= DOME_BUILD_CREW_RADIUS,
    );
    if (localCrew.length < DOME_BUILD_CREW_SIZE) {
      return {
        stage: "stage-team",
        title: `Reúne una cuadrilla en ${nextStatus.name}`,
        guidance: `${localCrew.length}/${DOME_BUILD_CREW_SIZE} slimes en la plaza. Lleva al menos dos; ${hazard} El refugio no se construye a distancia.`,
        current: localCrew.length,
        target: DOME_BUILD_CREW_SIZE,
        progressLabel: "slimes en la plaza",
        targetPoint: { x: dome.x, y: dome.y },
        targetLabel: dome.name,
      };
    }

    return {
      stage: "build",
      title: `Construye el puesto en ${nextStatus.name}`,
      guidance: `Cuadrilla reunida. Pulsa 3 y haz clic en la plaza (${dome.costMinerals} minerales).`,
      current: 0,
      target: 1,
      progressLabel: "refugio construido",
      targetPoint: { x: dome.x, y: dome.y },
      targetLabel: dome.name,
    };
  }

  if (!nextStatus.adaptedColony) {
    if (nativeColony) {
      return {
        stage: "escort",
        title: `Asegura a ${nativeColony.label} en el puesto`,
        guidance: `Selecciona a ${nativeColony.label} y haz clic derecho en ${dome.name}; espera dentro del radio seguro hasta que se adapte. La tecla 5 vuelve al refugio construido más cercano. ${hazard}`,
        current: 0,
        target: 1,
        progressLabel: "colonia adaptada",
        targetPoint: { x: dome.x, y: dome.y },
        targetLabel: dome.name,
      };
    }

    return {
      stage: wildSlime ? "recruit" : "explore-biome",
      title: wildSlime ? `Recluta un slime de ${nativeLabels}` : `Busca afinidades: ${nativeLabels}`,
      guidance: wildSlime
        ? "Asígnale un reclutador con clic derecho y usa néctar o un contraelemento; no se unirá por construir cerca."
        : `Explora este hábitat hasta localizar una afinidad nativa. ${hazard}`,
      current: wildSlime?.tameProgress ?? 0,
      target: 1,
      progressLabel: "confianza",
      targetPoint: wildSlime ? { x: wildSlime.x, y: wildSlime.y } : { x: dome.x, y: dome.y },
      targetLabel: wildSlime?.label ?? nextStatus.name,
    };
  }

  if (!nextStatus.regenerativeFood) {
    const food = state.foodNodes
      .filter((candidate) => candidate.regrows && candidate.amount > 0)
      .sort((a, b) => distance(a, dome) - distance(b, dome))[0];
    return {
      stage: "sustain",
      title: `Asegura alimento cerca de ${nextStatus.name}`,
      guidance: "El puesto necesita una fuente renovable accesible para sostener a su equipo; no agotes el último nodo.",
      current: 0,
      target: 1,
      progressLabel: "fuente regenerativa",
      targetPoint: food ? { x: food.x, y: food.y } : { x: biome.x, y: biome.y },
      targetLabel: food?.kind === "nectar" ? "néctar" : "hongos nutritivos",
    };
  }

  if (!fieldResearch.habitats.find((habitat) => habitat.biomeId === nextStatus.biomeId)?.nativeRecorded) {
    return {
      stage: "explore-biome",
      title: `Registra una especie de ${nextStatus.name}`,
      guidance: `Observa un espécimen de afinidad ${nativeLabels} en su hábitat para incorporarlo al atlas.`,
      current: 0,
      target: 1,
      progressLabel: "especie registrada",
      targetPoint: { x: dome.x, y: dome.y },
      targetLabel: nextStatus.name,
    };
  }

  return {
    stage: "complete",
    title: `Hábitat documentado: ${nextStatus.name}`,
    guidance: "El espécimen nativo está registrado y el equipo puede sostener una nueva expedición.",
    current: fieldResearch.recordedHabitats,
    target: statuses.length,
    progressLabel: "hábitats documentados",
    targetPoint: { x: dome.x, y: dome.y },
    targetLabel: dome.name,
  };
}

function isExplored(state: GameState, point: WorldPoint): boolean {
  return state.explored[worldToFogIndex(point.x, point.y).index] === 1;
}

function isSiteDiscovered(state: GameState, dome: WorldPoint): boolean {
  return isExplored(state, dome) || state.slimes.some((slime) =>
    slime.faction === "colony" && distance(slime, dome) <= DOME_SAFE_RADIUS,
  );
}

function distance(a: WorldPoint, b: WorldPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function getActiveRefuge(state: GameState): GameState["domes"][number] {
  const builtDomes = state.domes.filter((dome) => dome.built);
  const selectedCrew = state.slimes.filter((slime) => slime.faction === "colony" && slime.selected);
  const activeCrew = selectedCrew.length > 0
    ? selectedCrew
    : state.slimes.filter((slime) => slime.faction === "colony");
  if (activeCrew.length === 0) return builtDomes[0] ?? state.domes[0];

  return [...builtDomes].sort((a, b) => {
    const averageDistance = (dome: GameState["domes"][number]) =>
      activeCrew.reduce((total, slime) => total + distance(slime, dome), 0) / activeCrew.length;
    return averageDistance(a) - averageDistance(b);
  })[0] ?? state.domes[0];
}

function distanceToNetwork(state: GameState, biomeId: string): number {
  const target = state.domes.find((dome) => dome.biomeId === biomeId);
  if (!target) return Number.POSITIVE_INFINITY;
  const builtDomes = state.domes.filter((dome) => dome.built);
  return builtDomes.length === 0
    ? Number.POSITIVE_INFINITY
    : Math.min(...builtDomes.map((dome) => distance(target, dome)));
}

function describeHazard(biome: (typeof BIOME_ZONES)[number]): string {
  switch (biome.hazard) {
    case "heat":
      return `Calor extremo (${Math.round(biome.baseTempC)}°C): Fuego/Magma resisten mejor; vigila la energía.`;
    case "cold":
      return `Frío extremo (${Math.round(biome.baseTempC)}°C): Hielo resiste mejor; prepara el regreso.`;
    case "acid":
      return "Charcas ácidas desgastan a la colonia; Ácido tolera mejor el hábitat y disuelve roca rápido.";
    case "darkness":
      return "La oscuridad reduce la visión; Luz Fría/Destello exploran con más alcance.";
    case "none":
      return "Una expedición sin refugio consume energía.";
  }
}