/**
 * M4-6: a template of the project — the layers it puts down, the parameters it offers, and the instances that use it.
 *
 * **A template is never changed by an instance.** An instance is a copy of the template's layers with the person's
 * own values put in; two instances with different values do not see each other, and the template itself is the same
 * before and after. The values that were set are kept on the layers as **bindings** — which parameter, which value —
 * so an instance can be written down and read back, and so a panel can show what is set and what is not.
 *
 * **What a parameter changes**: the words (`text`), the colour (`color`), the size (`size` — the factor the layer is
 * drawn at), the place (`position` — a pair), and whether the layer is shown (`boolean`). A parameter says which layer
 * of the template it speaks to, so one template can offer the same kind of parameter for several layers.
 *
 * **Where the templates live**: in the project itself (`.film/graphic-templates.json`), the way the project's other
 * editor state lives — so the templates travel with the project, and are not an exchange package.
 *
 * Pure: no DOM, no React, no file system (the store is `src/graphic-templates.mjs`).
 */
import type { GraphicLayer, GraphicScene, TemplateParamBinding } from './scene.ts';

/** What a parameter changes. */
export type TemplateParamType = 'text' | 'color' | 'size' | 'position' | 'boolean';

/** Every kind of parameter a template can offer. */
export const TEMPLATE_PARAM_TYPES: readonly TemplateParamType[] = ['text', 'color', 'size', 'position', 'boolean'];

/** One parameter a template offers. */
export interface TemplateParam {
  /** The parameter's name — the key a binding uses. */
  param: string;
  /** What it changes. */
  type: TemplateParamType;
  /** Which layer of the template it speaks to. */
  layerId: string;
  /** What the person calls it. */
  label?: string;
  /** What it is when nothing is set. */
  default?: string | number | boolean;
}

/** A place where the person's own picture goes. */
export interface TemplateSlot {
  /** The layer of the template the picture goes into. */
  layerId: string;
  /** What the slot is for. */
  label?: string;
}

/** A template: its name, the parameters it offers, its slots, and the scene it puts down. */
export interface GraphicTemplate {
  id: string;
  name: string;
  params: TemplateParam[];
  slots?: TemplateSlot[];
  scene: GraphicScene;
}

/** The value a binding takes. */
export type BindingValue = string | number | boolean | readonly number[];

/** A copy of something, so a change to the copy cannot reach the original. */
const clone = <T>(value: T): T => (value == null ? value : JSON.parse(JSON.stringify(value)) as T);

/**
 * The parameter of a template, by its name.
 */
export function paramOf(template: GraphicTemplate, name: string): TemplateParam | null {
  return template.params.find((p) => p.param === name) ?? null;
}

/**
 * One layer with a binding put into it — or null when the binding was not understood.
 *
 * A binding that names no parameter of the template, or a value of the wrong kind, changes nothing: the layer comes
 * back as it was, and nothing is remembered. Nothing is thrown at the reader — a template written by somebody else is
 * read, not trusted.
 */
export function applyBinding(layer: GraphicLayer, param: TemplateParam, value: BindingValue): GraphicLayer | null {
  const next: GraphicLayer = { ...layer, transform: { ...layer.transform }, appearance: { ...layer.appearance, strokes: [...layer.appearance.strokes], shadows: [...layer.appearance.shadows] } };
  switch (param.type) {
    case 'text': {
      if (typeof value !== 'string') return null;
      next.text = { ...(layer.text ?? { content: '' }), content: value };
      return next;
    }
    case 'color': {
      if (typeof value !== 'string') return null;
      next.appearance = { ...next.appearance, fill: { color: value } };
      return next;
    }
    case 'size': {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
      next.transform = { ...next.transform, scaleX: value, scaleY: value, uniformScale: true };
      return next;
    }
    case 'position': {
      if (!Array.isArray(value) || value.length < 2) return null;
      const [x, y] = value;
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null;
      next.transform = { ...next.transform, x, y };
      return next;
    }
    default: {
      if (typeof value !== 'boolean') return null;
      next.visible = value;
      return next;
    }
  }
}

/**
 * An instance of a template: a copy of its layers with the person's values put in.
 *
 * **The template is not touched** — its layers are copied before anything is changed, so the template is the same
 * before and after, and two instances with different values do not see each other.
 */
export function instantiate(
  template: GraphicTemplate,
  bindings: readonly TemplateParamBinding[] = [],
): GraphicScene {
  const scene = clone(template.scene);
  const layers = scene.layers.map((layer) => {
    let next = layer;
    const own: TemplateParamBinding[] = [];
    for (const binding of bindings) {
      const param = paramOf(template, binding.param);
      /* a parameter speaks to one layer of the template: the others are not touched */
      if (!param || param.layerId !== layer.id) continue;
      const changed = applyBinding(next, param, binding.value as BindingValue);
      /* a value that was not understood is not remembered either */
      if (!changed) continue;
      next = changed;
      own.push({ param: binding.param, value: binding.value as string | number | boolean });
    }
    return own.length ? { ...next, templateBindings: [...(next.templateBindings ?? []), ...own] } : next;
  });
  return { ...scene, templateId: template.id, layers };
}

/** The bindings of a scene: what was set, and to what. */
export function bindingsOf(scene: GraphicScene): TemplateParamBinding[] {
  const out: TemplateParamBinding[] = [];
  for (const layer of scene.layers) {
    for (const binding of layer.templateBindings ?? []) out.push({ ...binding });
  }
  return out;
}

/** The template of a scene, by the id it carries. */
export function templateOf(templates: readonly GraphicTemplate[], scene: GraphicScene): GraphicTemplate | null {
  if (!scene.templateId) return null;
  return templates.find((t) => t.id === scene.templateId) ?? null;
}

/**
 * A template written down: its name, its parameters, its slots and its scene, in a fixed order, so the same
 * template always writes the same text.
 */
export function serializeTemplate(template: GraphicTemplate): string {
  return JSON.stringify({
    id: template.id,
    name: template.name,
    params: template.params.map((p) => ({
      param: p.param,
      type: p.type,
      layerId: p.layerId,
      ...(p.label != null ? { label: p.label } : {}),
      ...(p.default != null ? { default: p.default } : {}),
    })),
    ...(template.slots ? { slots: template.slots.map((s) => ({ layerId: s.layerId, ...(s.label != null ? { label: s.label } : {}) })) } : {}),
    scene: template.scene,
  });
}

/**
 * A template read back from its text. A file that is not a template is no template (nothing is thrown at the
 * reader): the templates of a project are written by the app and by people, and one bad file must not take the
 * feature down.
 */
export function readTemplate(text: string): GraphicTemplate | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id) return null;
  if (typeof r.name !== 'string' || !r.name) return null;
  if (!r.scene || typeof r.scene !== 'object' || Array.isArray(r.scene)) return null;
  const scene = r.scene as { version?: unknown; layers?: unknown; templateId?: unknown };
  const layers = Array.isArray(scene.layers) ? scene.layers : [];
  return {
    id: r.id,
    name: r.name,
    params: Array.isArray(r.params)
      ? r.params
        .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object' && !Array.isArray(p))
        .filter((p) => typeof p.param === 'string' && typeof p.layerId === 'string')
        .map((p) => ({
          param: p.param as string,
          type: (TEMPLATE_PARAM_TYPES as readonly string[]).includes(p.type as string) ? p.type as TemplateParamType : 'text',
          layerId: p.layerId as string,
          ...(typeof p.label === 'string' ? { label: p.label } : {}),
          ...(typeof p.default === 'string' || typeof p.default === 'number' || typeof p.default === 'boolean' ? { default: p.default } : {}),
        }))
      : [],
    ...(Array.isArray(r.slots)
      ? { slots: r.slots.filter((s): s is Record<string, unknown> => !!s && typeof s === 'object').map((s) => ({ layerId: String(s.layerId ?? ''), ...(typeof s.label === 'string' ? { label: s.label } : {}) })) }
      : {}),
    scene: {
      version: typeof scene.version === 'number' ? scene.version : 1,
      layers: layers as GraphicScene['layers'],
      ...(typeof scene.templateId === 'string' ? { templateId: scene.templateId } : {}),
    },
  };
}

/**
 * The templates of a project without one — what a delete leaves behind, and what an undo puts back.
 *
 * The delete is one write of the whole list, so the undo is the list as it was: nothing is half-deleted and nothing
 * is lost that was not asked for.
 */
export function removeTemplate(templates: readonly GraphicTemplate[], id: string): GraphicTemplate[] {
  return templates.filter((t) => t.id !== id);
}

/** The list with a template put back (what an undo of a delete does). */
export function restoreTemplate(templates: readonly GraphicTemplate[], template: GraphicTemplate): GraphicTemplate[] {
  const rest = templates.filter((t) => t.id !== template.id);
  return [...rest, template];
}
