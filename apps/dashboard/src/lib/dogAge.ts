import type { Dog } from "../../../../packages/shared/types/index.ts";

/** A dog's age in words from its birth date, like "3 years old". Null when the
 * date is missing or can't be read. */
export function formatDogAge(birthdate: string | null | undefined, now = new Date()): string | null {
  if (!birthdate) return null;
  const born = new Date(`${birthdate.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(born.getTime()) || born > now) return null;

  let months =
    (now.getFullYear() - born.getFullYear()) * 12 + now.getMonth() - born.getMonth();
  if (now.getDate() < born.getDate()) months -= 1;

  if (months < 1) return "Under 1 month old";
  if (months < 12) return `${months} ${months === 1 ? "month" : "months"} old`;
  const years = Math.floor(months / 12);
  return `${years} ${years === 1 ? "year" : "years"} old`;
}

/** Who a dog is in one line, like "Aspin · Male · 8 years old · 10 kg". Leaves
 * out anything missing or unknown, so it can be empty. */
export function dogProfileLine(dog: Dog): string {
  return [
    dog.breed?.trim(),
    dog.sex && dog.sex[0].toUpperCase() + dog.sex.slice(1),
    formatDogAge(dog.birthdate),
    dog.weight_kg && `${dog.weight_kg} kg`,
  ]
    .filter((part) => part && !/^unknown\b/i.test(part))
    .join(" · ");
}
