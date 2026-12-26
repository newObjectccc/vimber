export default {
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: {
    target: 'safari16', outDir: 'dist',
    // Keep the terminal library independent from the app and plugin chunks.
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: 'xterm', test: /node_modules\/@xterm\// }] } },
    },
  },
};
