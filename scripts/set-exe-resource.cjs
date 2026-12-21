/**
 * 写入/检查 Windows exe 的图标与版本信息（纯 JS，无需 Wine / rcedit）
 *
 * 用法：
 *   node scripts/set-exe-resource.cjs <exe> <ico> set [version]
 *   node scripts/set-exe-resource.cjs <exe> <ico> inspect
 */
const fs = require('fs');
const ResEdit = require('resedit');
const PELib = require('pe-library');

const [exePath, icoPath, mode = 'inspect', version = '0.0.0'] = process.argv.slice(2);
if (!exePath || !icoPath) {
  console.error('usage: node set-exe-resource.cjs <exe> <ico> [set|inspect] [version]');
  process.exit(1);
}

const data = fs.readFileSync(exePath);
const pe = PELib.NtExecutable.from(data, { ignoreCert: true });
const res = PELib.NtExecutableResource.from(pe);

if (mode === 'inspect') {
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  console.log('icon groups:', groups.map((g) => ({ id: g.id, lang: g.lang, count: g.icons.length })));
  const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
  if (vi) {
    console.log('strings:', vi.getStringValues({ lang: 1033, codepage: 1200 }));
    console.log('fixed:', {
      fileVersionMS: vi.fixedInfo.fileVersionMS,
      fileVersionLS: vi.fixedInfo.fileVersionLS,
      productVersionMS: vi.fixedInfo.productVersionMS,
      productVersionLS: vi.fixedInfo.productVersionLS,
    });
  }
  process.exit(0);
}

// 1) 替换主图标组（id 1, lang 1033）为 ico 里的全部尺寸
const ico = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
  res.entries,
  1,
  1033,
  ico.icons.map((i) => i.data),
);

// 2) 写入版本资源
const parts = version.split('.').map((n) => parseInt(n, 10) || 0);
const [a = 0, b = 0, c = 0, d = 0] = parts;
const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0] || ResEdit.Resource.VersionInfo.createEmpty();
const lang = { lang: 1033, codepage: 1200 };
vi.removeAllStringValues(lang, false);
vi.setStringValues(lang, {
  ProductName: '藏卷',
  FileDescription: '藏卷 · 读书 App',
  CompanyName: '藏卷',
  InternalName: '藏卷',
  OriginalFilename: '藏卷.exe',
  FileVersion: `${a}.${b}.${c}.${d}`,
  ProductVersion: `${a}.${b}.${c}.${d}`,
  LegalCopyright: 'Copyright © 2026 藏卷',
});
vi.setFileVersion(a, b, c, d, 1033);
vi.setProductVersion(a, b, c, d, 1033);
vi.outputToResourceEntries(res.entries);

res.outputResource(pe);
fs.writeFileSync(exePath, Buffer.from(pe.generate()));
console.log('done:', exePath, 'version:', version);