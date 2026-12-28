export default {
  oxc: { jsx: { importSource: 'preact' } },
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  // Avoid scanning generated Pocket previews and Tauri's embedded HTML as source.
  optimizeDeps: {
    entries: ['index.html', 'test/keyboard.html'],
    // Avoid reloading an open plugin as the first dev worker is created.
    include: ['quickjs-emscripten-core', '@jitl/quickjs-singlefile-mjs-release-sync/ffi', '@jitl/quickjs-singlefile-mjs-release-sync/emscripten-module'],
  },
  build: {
    target: 'safari16',
    outDir: 'dist',
    // Keep the terminal, text editor, Vim and Markdown engines in separate
    // cacheable bundles. All are available for the very first keystroke.
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            // Load the GPU renderer with the project editor, not on startup.
            { name: 'terminal', test: /node_modules\/@xterm\/(?!addon-(?:webgl|unicode-graphemes)\/)/ },
            // Keep editor dependencies out of the entry. An editor -> entry
            // import would execute the editor before its bindings exist in WebKit.
            { name: 'editor', test: /node_modules\/(?:@codemirror|@marijn|crelt|style-mod|w3c-keyname)\// },
            { name: 'syntax', test: /node_modules\/@lezer\// },
            { name: 'vim', test: /node_modules\/@replit\// },
            { name: 'markdown', test: /node_modules\/(markdown-it|entities|linkify-it|mdurl|uc\.micro|punycode\.js)\// },
          ],
        },
      },
    },
  },
};
