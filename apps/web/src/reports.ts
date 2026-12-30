// The words of the "Relatórios" screen (block 5B). The numbers all come
// from the API; this only says them.

const monthName = new Intl.DateTimeFormat("pt-BR", {
  month: "long",
  year: "numeric",
  // The month is built at midnight UTC and read the same way: in the
  // phone's zone it would still be the month before.
  timeZone: "UTC",
});

/** "2027-01" gives "Janeiro de 2027". */
export function monthLabel(month: string): string {
  const name = monthName.format(new Date(`${month}-01T00:00:00Z`));
  return name.charAt(0).toUpperCase() + name.slice(1);
}
