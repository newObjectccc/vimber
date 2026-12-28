// Example sources are data, never imported as executable host modules.
const examples = import.meta.glob('../../../plugins/examples/*/plugin.json', { eager:true, import:'default' });
const code = import.meta.glob('../../../plugins/examples/*/main.js', { eager:true, query:'?raw', import:'default' });
export const samples = Object.entries(examples).map(([path,manifest]) => ({
  manifest, code: code[path.replace(/plugin\.json$/, 'main.js')],
}));
