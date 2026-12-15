// Builds the Windows app folder: out/DJ Danny-win32-x64/DJ Danny.exe
// Run on Windows (GitHub Actions does this for every push).
import { packager } from '@electron/packager';

const paths = await packager({
  dir: '.',
  name: 'DJ Danny',
  executableName: 'DJ Danny',
  platform: 'win32',
  arch: 'x64',
  out: 'out',
  overwrite: true,
  asar: true,
  prune: true,
  ignore: [/^\/out($|\/)/, /^\/test($|\/)/, /^\/scripts($|\/)/, /^\/\.github($|\/)/, /^\/smoke-report/, /\.zip$/],
  appCopyright: 'Private use',
});
console.log('Built:', paths.join(', '));
