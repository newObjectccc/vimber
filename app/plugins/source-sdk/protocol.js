// No host or Node dependencies. This file is also shipped to adapter authors.
export const FORMAT = 'vimber-source/1';
export const DOMAIN = 'Vimber source v1\n';
export const SERVICES = Object.freeze({
  'source-linear':['Linear','linear.mcp'],
  'source-outlook':['Outlook','outlook.flagged'],
  'source-feishu':['飞书','feishu.my_tasks'],
});
export const signed = id => Object.hasOwn(SERVICES,id);
export const LIMIT = 256 * 1024;
export const POINT = 'workstation.source';
export const version = value => typeof value === 'string' && /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.test(value);
export const size = s => new TextEncoder().encode(s).length;

function require(ok, message) { if (!ok) throw Error(message); }
function keys(record, names) {
  require(record && typeof record === 'object' && !Array.isArray(record) &&
    Object.keys(record).every(k => names.includes(k)), '来源包字段无效');
}
const title = (s,max) => typeof s === 'string' && s && s.trim() === s && [...s].length <= max &&
  !/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(s);

// A host of extension points can change its release independently of each point.
export function compatibility(m, provider) {
  if (!provider?.enabled) return '请先启用 Work Station';
  const p = provider.pack;
  const wanted = m.dependencies['work-station'].slice(1).split('.').map(Number);
  const actual = version(p?.version) && p.version.split('.').map(Number);
  if (!actual || actual[0] !== wanted[0] || actual[1] < wanted[1] ||
    actual[1] === wanted[1] && actual[2] < wanted[2] ||
    p.extensionPoints?.[POINT] !== m.contributes[POINT].api)
    return '需要 Work Station ' + m.dependencies['work-station'] + ' 和来源接口 v1';
  return '';
}

export function manifest(m) {
  keys(m, ['api','id','version','name','description','dependencies','contributes']);
  require(m.api === 1 && typeof m.id === 'string' && /^source-[a-z][a-z0-9-]{0,32}$/.test(m.id) &&
    version(m.version), '需要来源 API 1、source- 开头的短名称和三段版本号');
  require(title(m.name,36) && title(m.description,200), '请检查来源名称和说明');
  keys(m.dependencies,['work-station']);
  const range = m.dependencies['work-station'];
  require(typeof range === 'string' && range[0] === '^' && version(range.slice(1)) && !range.startsWith('^0.'), '请声明 Work Station 主版本依赖');
  keys(m.contributes,[POINT]);
  const e = m.contributes[POINT];
  keys(e,['api','input','capabilities','noun']);
  require(e.api === 1 && title(e.noun,10), '不支持的来源接口或任务名称');
  const service = SERVICES[m.id];
  if (service) {
    require(m.name === service[0] && e.input === service[1], '官方来源与读取方式不匹配');
  } else {
    require(['snapshot','embedded'].includes(e.input) && !Object.values(SERVICES)
      .some(([name])=>name.toLowerCase()===m.name.toLowerCase()), '请使用自定义名称和本地输入');
  }
  require(Array.isArray(e.capabilities) && new Set(e.capabilities).size === e.capabilities.length &&
    e.capabilities.every(c => ['projects','comments','attachments'].includes(c)), '来源能力无效');
  return m;
}

export function readSource(raw) {
  require(typeof raw === 'string' && size(raw) <= LIMIT, '来源包不能超过 256 KiB');
  const envelope = JSON.parse(raw);
  keys(envelope,['format','payload','signature']);
  require(envelope.format === FORMAT && typeof envelope.payload === 'string', '来源包格式无效');
  const payload = JSON.parse(envelope.payload);
  keys(payload,['manifest','code']);
  const m = manifest(payload.manifest);
  require(typeof payload.code === 'string' && payload.code.trim(), '缺少来源脚本');
  if (signed(m.id)) require(typeof envelope.signature === 'string' && envelope.signature.length === 88, '缺少官方来源发布签名');
  else require(envelope.signature === undefined, '仅官方来源支持固定发布者签名');
  return { ...payload, envelope };
}
