// A template's contents stay inert. Only text nodes reach the React document.
export function noteText(html: string) {
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('script, style, template, iframe, object, noscript, [hidden]').forEach(node => node.remove());
  template.content.querySelectorAll('br').forEach(node => node.replaceWith('\n'));
  template.content.querySelectorAll('p, div, tr, li, pre, h1, h2, h3, h4, section').forEach(node => node.append('\n'));
  return (template.content.textContent ?? '').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
