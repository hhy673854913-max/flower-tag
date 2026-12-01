'use strict';
/* miniprogram-ci 自动化测试：预览 + 真机测试辅助 */
const ci = require('miniprogram-ci');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const PRIVATE_KEY_PATH = 'C:\\space\\小程序\\上传私钥\\private.wxb7dc3db65bb7edc0.key';

async function main() {
  if (!fs.existsSync(PRIVATE_KEY_PATH)) {
    console.error('私钥不存在:', PRIVATE_KEY_PATH);
    process.exit(1);
  }

  const project = new ci.Project({
    appid: 'wxb7dc3db65bb7edc0',
    type: 'miniProgram',
    projectPath: ROOT,
    privateKeyPath: PRIVATE_KEY_PATH,
    ignores: ['node_modules/**/*', 'scripts/**/*', 'reports/**/*', '.trae/**/*']
  });

  // 1. 编译检查
  console.log('=== 编译检查 ===');
  try {
    const compileResult = await ci.preview({
      project,
      desc: 'defer-original-upload 自动化测试',
      setting: {
        es6: true,
        es7: true,
        minify: true,
        autoPrefixWXSS: true,
        minifyWXML: true
      },
      qrcodeFormat: 'image',
      qrcodeOutputDest: path.join(ROOT, 'ci-preview-qr.png'),
      onProgressUpdate: (task) => {
        if (task._status === 'done') {
          console.log(`✓ ${task._msg}`);
        }
      }
    });
    console.log('编译成功，预览二维码已生成: ci-preview-qr.png');
    console.log('预览结果:', JSON.stringify({
      subPackageInfo: compileResult.subPackageInfo,
      pluginInfo: compileResult.pluginInfo
    }, null, 2));
  } catch (e) {
    console.error('编译失败:', e.message);
    process.exit(1);
  }

  // 2. 代码上传（可选，用于体验版）
  if (process.argv.includes('--upload')) {
    console.log('\n=== 代码上传 ===');
    try {
      const uploadResult = await ci.upload({
        project,
        version: '1.0.0-ci',
        desc: 'defer-original-upload 自动化测试',
        setting: {
          es6: true,
          es7: true,
          minify: true,
          autoPrefixWXSS: true,
          minifyWXML: true
        },
        onProgressUpdate: (task) => {
          if (task._status === 'done') {
            console.log(`✓ ${task._msg}`);
          }
        }
      });
      console.log('上传成功，版本:', uploadResult.version);
    } catch (e) {
      console.error('上传失败:', e.message);
      process.exit(1);
    }
  }

  console.log('\n=== 测试建议 ===');
  console.log('1. 扫码上方二维码进入预览');
  console.log('2. 测试上传页：选图后应只显示 3 步（生成缩略图→上传缩略图→检查图片→AI整理）');
  console.log('3. 测试确认页：点保存应显示原图上传进度');
  console.log('4. 测试保存失败：断网后重试，标签应保留');
}

main().catch(e => { console.error(e); process.exit(1); });
