const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');

const config = getDefaultConfig(__dirname);
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '../shared')];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules'), path.resolve(__dirname, '../node_modules')];
// npm may keep Expo's bundled icons nested. Resolve them from Expo's closure
// without declaring another dependency in the companion app.
const expoDirectory = path.dirname(require.resolve('expo/package.json'));
config.resolver.extraNodeModules = {
  ...config.resolver.extraNodeModules,
  '@expo/vector-icons': path.dirname(require.resolve('@expo/vector-icons/package.json', { paths: [expoDirectory] })),
};

// Runtime shared modules (money/date formatting and report metadata) must also
// resolve in Metro, independently of editor-only TypeScript path aliases.
config.resolver.resolveRequest = (context, name, platform) => {
  if (name.startsWith('@shared/')) {
    return { type: 'sourceFile', filePath: path.resolve(__dirname, '../shared', `${name.slice(8)}.ts`) };
  }
  // Browser preview only: browsers have no secure keychain, so the web build
  // uses a localStorage stand-in. Phone builds keep expo-secure-store.
  if (platform === 'web' && name === 'expo-secure-store') {
    return { type: 'sourceFile', filePath: path.resolve(__dirname, 'dev/web-secure-store.ts') };
  }
  // Browser preview only: sales and stock drafts (new order, take payment,
  // count, receive) and the pending-bills index need a document folder; give
  // src/sales/draft-files.ts, src/stock/stock-drafts.ts and
  // src/services/receipt-queue.ts a localStorage stand-in on web only.
  if (
    platform === 'web' &&
    name === 'expo-file-system/legacy' &&
    /[\\/]src[\\/](sales[\\/]draft-files|stock[\\/]stock-drafts|services[\\/]receipt-queue)\.ts$/.test(context.originModulePath)
  ) {
    return { type: 'sourceFile', filePath: path.resolve(__dirname, 'dev/web-draft-files.ts') };
  }
  // Browser preview only: no SQLCipher in a browser, so cloud data uses a plain
  // web SQLite stand-in. The stand-in itself still imports the real module.
  const webDb = path.resolve(__dirname, 'dev/web-expo-db.ts');
  if (platform === 'web' && /(^|\/)expo-db$/.test(name) && context.originModulePath !== webDb) {
    return { type: 'sourceFile', filePath: webDb };
  }
  return context.resolveRequest(context, name, platform);
};
// expo-sqlite's web build needs its .wasm file and shared memory (cross-origin
// isolation headers). Both only affect the browser preview's dev server.
config.resolver.assetExts = [...config.resolver.assetExts, 'wasm'];
config.server = {
  ...config.server,
  enhanceMiddleware: (middleware) => (request, response, next) => {
    response.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    return middleware(request, response, next);
  },
};

// NativeWind turns global.css + tailwind.config.js into native styles.
module.exports = withNativeWind(config, { input: './global.css' });
