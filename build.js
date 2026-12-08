const fs = require('fs');
// Assemble the page from its parts, then inline the proof library, engine and creature builder.
const parts = ['head.html', 'body.html', 'report.html', 'core3d.html', 'hud.js'].map(f => fs.readFileSync('parts/' + f, 'utf8')).join('')
  .replace('/*DIRECTOR*/', () => fs.readFileSync('parts/director.js', 'utf8'));
fs.writeFileSync('viewer3d.src.html', parts);
const eng = fs.readFileSync('proof.js', 'utf8') + '\n' + fs.readFileSync('engine.js', 'utf8');
const cre = fs.readFileSync('creatures.js', 'utf8');
const make = tag => parts.replace('<!--THREE-->', () => tag).replace('/*ENGINE*/', () => eng).replace('/*CREATURES*/', () => cre);
fs.mkdirSync('dist', { recursive: true }); fs.mkdirSync('test', { recursive: true });
fs.writeFileSync('dist/index.html', make('<script src="https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.min.js"></script>'));
fs.writeFileSync('test/index.html', make('<script src="../node_modules/three/build/three.min.js"></script>'));
console.log('built', (fs.statSync('dist/index.html').size / 1024).toFixed(0) + ' KB');
