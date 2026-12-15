// Builds the Windows app folder: out/Daniel DJ-win32-x64/Daniel DJ.exe
// Run on Windows (GitHub Actions does this for every push).
import { packager } from '@electron/packager';

const paths = await packager({
  dir: '.',
  name: 'Daniel DJ',
  executableName: 'Daniel DJ',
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
