import { textOf, valueAt } from './paths';
import type { Components, Data, Schema, SeoFields } from './types';

/** An image as the form holds it. */
export interface Picture {
  url: string;
  name?: string;
  width?: number;
  height?: number;
}

/** A text of the page that search engines read, and where in the form it lives. */
export interface Slot {
  path: string;
  value: string;
}

export interface Seo {
  title: Slot | null;
  description: Slot | null;
  /** Where the image for sharing goes. Null when there is no place for one. */
  imagePath: string | null;
  image: Picture | null;
  /** What social networks are given, when it differs from the above. */
  social: { title: string; description: string; image: Picture | null };
  robots: string;
  canonical: string;
  /** Set while the component has not been added to the entry yet. */
  missing?: { path: string; defaults: Data };
}

const has = (schema: Schema | undefined, ...names: string[]): boolean =>
  names.every((name) => Boolean(schema?.attributes?.[name]));

/** Recognised by its fields, because projects keep it under different names. */
export const isSeoComponent = (schema: Schema | undefined): boolean =>
  has(schema, 'metaTitle', 'metaDescription');

const pictureOf = (value: unknown): Picture | null => {
  const file = Array.isArray(value) ? value[0] : value;
  if (!file?.url || (file.mime && !String(file.mime).startsWith('image/'))) return null;
  return { url: file.url, name: file.name, width: file.width, height: file.height };
};

/** The newer `openGraph` component, or a list of one per network, as older projects have. */
const socialOf = (schema: Schema, components: Components, value: Data): Seo['social'] => {
  for (const [name, attribute] of Object.entries(schema.attributes)) {
    if (attribute.type !== 'component' || !attribute.component) continue;
    const nested = components[attribute.component];
    if (has(nested, 'ogTitle') && !attribute.repeatable) {
      return {
        title: textOf(value[name]?.ogTitle),
        description: textOf(value[name]?.ogDescription),
        image: pictureOf(value[name]?.ogImage),
      };
    }
    if (has(nested, 'socialNetwork', 'title')) {
      const all: Data[] = [value[name] ?? []].flat();
      const one = all.find(({ socialNetwork }) => socialNetwork === 'Facebook') ?? all[0];
      return {
        title: textOf(one?.title),
        description: textOf(one?.description),
        image: pictureOf(one?.image),
      };
    }
  }
  return { title: '', description: '', image: null };
};

const defaultsOf = (schema: Schema): Data =>
  Object.fromEntries(
    Object.entries(schema.attributes)
      .filter(([, attribute]) => attribute.default !== undefined)
      .map(([name, attribute]) => [name, attribute.default])
  );

const fromComponent = (
  path: string,
  schema: Schema,
  components: Components,
  value: Data | null | undefined
): Seo => {
  const data = value ?? {};
  const canonicalName = ['canonicalURL', 'canonicalUrl', 'canonical'].find(
    (name) => schema.attributes[name]
  );
  return {
    title: { path: `${path}.metaTitle`, value: textOf(data.metaTitle) },
    description: { path: `${path}.metaDescription`, value: textOf(data.metaDescription) },
    imagePath: has(schema, 'metaImage') ? `${path}.metaImage` : null,
    image: pictureOf(data.metaImage),
    social: socialOf(schema, components, data),
    robots: textOf(data.metaRobots),
    canonical: canonicalName ? textOf(data[canonicalName]) : '',
    ...(value ? {} : { missing: { path, defaults: defaultsOf(schema) } }),
  };
};

const fromFields = (fields: SeoFields, values: Data): Seo => {
  const slot = (path?: string): Slot | null =>
    path ? { path, value: textOf(valueAt(values, path)) } : null;
  return {
    title: slot(fields.title),
    description: slot(fields.description),
    imagePath: fields.image ?? null,
    image: fields.image ? pictureOf(valueAt(values, fields.image)) : null,
    social: { title: '', description: '', image: null },
    robots: '',
    canonical: '',
  };
};

/**
 * Where this content type keeps its SEO, in the order a developer would expect:
 * what the configuration says, the component on the entry, one inside a dynamic
 * zone. Null when it has none, and then Foghorn stays out of the way.
 */
export const findSeo = (
  values: Data,
  schema: Schema,
  components: Components,
  fields?: SeoFields
): Seo | null => {
  if (fields) return fromFields(fields, values);

  const attributes = Object.entries(schema.attributes);
  for (const [name, { type, component, repeatable }] of attributes) {
    if (type !== 'component' || !component || repeatable) continue;
    const found = components[component];
    if (isSeoComponent(found)) return fromComponent(name, found, components, values[name]);
  }
  for (const [name, { type }] of attributes) {
    if (type !== 'dynamiczone' || !Array.isArray(values[name])) continue;
    const index = values[name].findIndex((item: Data) =>
      isSeoComponent(components[item?.__component])
    );
    if (index === -1) continue;
    const item = values[name][index];
    return fromComponent(`${name}.${index}`, components[item.__component], components, item);
  }
  return null;
};

/**
 * Leaves out what the role may not see. The form does not hold those fields, and
 * "missing" would be wrong about a text that is only hidden.
 */
export const onlyReadable = (seo: Seo, canRead: (path: string) => boolean): Seo => ({
  ...seo,
  title: seo.title && canRead(seo.title.path) ? seo.title : null,
  description: seo.description && canRead(seo.description.path) ? seo.description : null,
  imagePath: seo.imagePath && canRead(seo.imagePath) ? seo.imagePath : null,
});

/** The form field to change, and its new value. A component that is not there yet is added. */
export const change = (seo: Seo, slot: Slot, value: string): [string, unknown] =>
  seo.missing
    ? [
        seo.missing.path,
        { ...seo.missing.defaults, [slot.path.slice(seo.missing.path.length + 1)]: value },
      ]
    : [slot.path, value];
