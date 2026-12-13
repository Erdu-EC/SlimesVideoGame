import { ELEMENT_LABELS } from "../game/gameConfig";
import { getGenomeTraits } from "../game/genetics";
import type { SlimeSpeciesRecord } from "../game/model";

const CONSISTENCY_LABELS: Readonly<Record<SlimeSpeciesRecord["consistency"], string>> = {
  shield: "acorazado",
  slippery: "ágil",
  gelatin: "gelatinoso",
};

function normalizeSearchText(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es");
}

export function filterSpeciesRecords(
  records: readonly SlimeSpeciesRecord[],
  query: string,
  element: SlimeSpeciesRecord["element"] | null,
): SlimeSpeciesRecord[] {
  const search = normalizeSearchText(query.trim());
  const recordsById = new Map(records.map((record) => [record.id, record]));

  return records.filter((record) => {
    if (element && record.element !== element) return false;
    if (!search) return true;

    const parents = record.parentSpeciesIds.map((id) => {
      const parent = recordsById.get(id);
      return parent
        ? `${ELEMENT_LABELS[parent.element]} ${CONSISTENCY_LABELS[parent.consistency]}`
        : "progenitor no observado";
    });
    const genome = Object.values(record.genome).map((value) => `${Math.round(value * 100)}%`);
    const searchableText = [
      ELEMENT_LABELS[record.element],
      CONSISTENCY_LABELS[record.consistency],
      `generación ${record.generation}`,
      ...record.habitats,
      ...getGenomeTraits(record.genome),
      ...genome,
      ...parents,
    ].join(" ");

    return normalizeSearchText(searchableText).includes(search);
  });
}