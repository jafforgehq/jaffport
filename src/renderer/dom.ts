type Child = Node | string | false | undefined;

type Props<K extends keyof HTMLElementTagNameMap> = Partial<
  Omit<HTMLElementTagNameMap[K], 'dataset' | 'children' | 'style'>
> & { data?: Record<string, string>; aria?: Record<string, string> };

/**
 * Creates an element. Text is always added as text nodes, so names and commands
 * from other processes can never become markup.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props<K> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  const { data, aria, ...rest } = props;
  Object.assign(element, rest);
  Object.assign(element.dataset, data);
  for (const [key, value] of Object.entries(aria ?? {})) element.setAttribute(`aria-${key}`, value);
  element.append(...children.filter((c): c is Node | string => c !== false && c !== undefined));
  return element;
}
