/**
 * 人设文本进入宿主提示词 section 前的模板净化。
 *
 * 宿主 interpolate（安装目录 resources/app.asar，只读取证）对 section 文本里的
 * `{{...}}` 组做硬校验：组名必须匹配 /^[a-z][a-z0-9_]*$/ 且在当轮注册变量表内，
 * 否则整轮系统提示词组装抛错（"malformed/unknown prompt variable reference ... in
 * section"），人设派发直接失败。市场/自建人设里带进来的 Go 模板变量（如 deep-research
 * 的 {{.CurrentDate}}，点前缀对 DSH 词法永不合法）必须在本边界改写成宿主可接受的文本。
 */

/** 宿主循环内置注册变量（asar offset 20314832 区域）：原样保留交给宿主渲染。 */
const HOST_BUILTIN_VARIABLES = new Set(['provider', 'model']);

/** 宿主同款的完整组匹配：锚定扫描位置，组内不含花括号。 */
const GROUP_AT = /^\{\{([^{}]*)\}\}/;

/** 当天本地日期，`YYYY-MM-DD`。 */
export function templateDate() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 把宿主 parser 会拒绝的 `{{...}}` 组改写成字面安全文本。宿主扫描到 `{{` 时：
 * 组名合法且在注册表内才执行；组不匹配但后面存在任意 `}}`、组名非法或未注册，
 * 整轮提示词组装都抛错。所以输出只允许出现宿主可执行的 `{{provider}}`/`{{model}}`：
 * - `{{.CurrentDate}}` → 当天本地日期（源系统该变量的语义就是"当前日期"）；
 * - `{{provider}}` / `{{model}}` → 原样保留（宿主循环已注册）；
 * - 其余完整组（Go 点变量、未知简单变量、大写/含空格名）→ 单花括号 `{名}`；
 * - 不构成完整组的 `{{`：连续 `{` 超过两个时整段拆成空格分隔（只拆首两个会与第三个
 *   拼回 `{{`）；恰好两个时先保留，收尾若输出后缀里还有 `}}` 再拆，避免宿主 malformed。
 */
export function sanitizePromptTemplate(text) {
  if (typeof text !== 'string' || !text.includes('{{')) return text;
  const parts = [];
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{{', i);
    if (open === -1) {
      parts.push({ text: text.slice(i) });
      break;
    }
    if (open > i) parts.push({ text: text.slice(i, open) });
    const group = GROUP_AT.exec(text.slice(open));
    if (group !== null) {
      const name = group[1];
      if (name === '.CurrentDate') parts.push({ text: templateDate() });
      else if (HOST_BUILTIN_VARIABLES.has(name)) parts.push({ text: group[0] });
      else parts.push({ text: `{${name}}` });
      i = open + group[0].length;
      continue;
    }
    let runEnd = open;
    while (text[runEnd] === '{') runEnd++;
    if (runEnd - open > 2) {
      parts.push({ text: Array(runEnd - open).fill('{').join(' ') });
      i = runEnd;
    } else {
      parts.push({ text: '{{', literal: true });
      i = open + 2;
    }
  }
  // 宿主的 malformed 检查看"该 {{ 之后是否还有任意 }}"，收尾按输出后缀回填。
  let suffixHasClose = false;
  for (let k = parts.length - 1; k >= 0; k--) {
    const part = parts[k];
    if (part.literal) {
      if (suffixHasClose) part.text = '{ {';
    } else if (part.text.includes('}}')) {
      suffixHasClose = true;
    }
  }
  return parts.map(part => part.text).join('');
}
