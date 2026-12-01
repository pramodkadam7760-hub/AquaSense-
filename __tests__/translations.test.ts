import en from '@/i18n/en.json';
import hi from '@/i18n/hi.json';
import kn from '@/i18n/kn.json';

type Catalog = { [key: string]: string | Catalog };

function entries(catalog: Catalog, prefix = ''): [string, string][] {
  return Object.entries(catalog).flatMap(([key, value]) =>
    typeof value === 'string' ? [[prefix + key, value]] : entries(value, `${prefix}${key}.`),
  );
}

const placeholders = (text: string) => (text.match(/{{[^}]+}}/g) ?? []).sort();
const english = new Map(entries(en));

test.each([['Hindi', hi], ['Kannada', kn]] as const)(
  '%s has every translation key and preserves interpolation variables',
  (_language, catalog) => {
    const translated = new Map(entries(catalog));
    expect([...translated.keys()].sort()).toEqual([...english.keys()].sort());
    const variableMismatches = [...english.keys()].filter(
      (key) =>
        placeholders(english.get(key) ?? '').join('|') !==
        placeholders(translated.get(key) ?? '').join('|'),
    );
    expect(variableMismatches).toEqual([]);
  },
);
