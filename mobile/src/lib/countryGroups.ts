import { COUNTRY_LIST } from '../data/countries';
import { countryGroupsKey } from './guestPassportKeys';
import { normalizeSearchText } from './searchText';

export type CountryGroup = { name: string; codes: string[] };
const validCodes = new Set(COUNTRY_LIST.map(row => row.alpha3));
export const groupNameLength = 48;
export const groupName = (value: string) => value.trim().replace(/\s+/g, ' ').normalize('NFC');

export function availableGroupName(groups: CountryGroup[], draft: string, editing: number) {
  const name = groupName(draft);
  const key = normalizeSearchText(name);
  return Boolean(key) && name.length <= groupNameLength && !/[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(name) &&
    !groups.some((item, i) => i !== editing && normalizeSearchText(item.name) === key);
}

function validated(value: unknown): CountryGroup[] {
  if (!Array.isArray(value)) throw Error('Invalid collection');
  const result: CountryGroup[] = [];
  for (const group of value) {
    if (typeof group?.name !== 'string' || !availableGroupName(result, group.name, -1) ||
      !Array.isArray(group.codes) || !group.codes.length || group.codes.length > validCodes.size ||
      new Set(group.codes).size !== group.codes.length || group.codes.some((code: string) => !validCodes.has(code))) {
      throw Error('Invalid collection');
    }
    result.push({ name: groupName(group.name), codes: [...group.codes] });
  }
  return result;
}

export function readCountryGroups(owner?: string | null) {
  return validated(JSON.parse(localStorage.getItem(countryGroupsKey(owner)) ?? '[]'));
}

// Private goals never update visited countries, card artwork or league points.
// Do not overwrite another window's edits or unreadable device data.
export function writeCountryGroups(owner: string | null | undefined, before: CountryGroup[], next: CountryGroup[]) {
  const groups = validated(next);
  if (JSON.stringify(readCountryGroups(owner)) !== JSON.stringify(before)) throw Error('Changed collection');
  if (groups.length) localStorage.setItem(countryGroupsKey(owner), JSON.stringify(groups));
  else localStorage.removeItem(countryGroupsKey(owner));
  return groups;
}
