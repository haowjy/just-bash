const NAMES =
  "alnum alpha ascii blank cntrl digit graph lower print punct space upper word xdigit";

/**
 * The POSIX classes that exist, as the regex engine reads them between
 * brackets (Map prevents prototype pollution)
 */
export const POSIX_CLASSES: ReadonlyMap<string, string> = new Map(
  NAMES.split(" ").map((name) => [name, `[:${name}:]`]),
);
