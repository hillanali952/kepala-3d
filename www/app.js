import * as THREE from 'three';
import {OrbitControls} from './vendor/OrbitControls.js';
import {GLTFExporter} from './vendor/GLTFExporter.js';
import {FilesetResolver, FaceLandmarker} from './vendor/vision_bundle.mjs';

const $ = id => document.getElementById(id), photos = {};
const say = t => $('status').textContent = t;
const OVAL = [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
const HOLES = [
  [33,7,163,144,145,153,154,155,133,173,157,158,159,160,161,246],
  [263,249,390,373,374,380,381,382,362,398,384,385,386,387,388,466],
  [78,95,88,178,87,14,317,402,318,324,308,415,310,311,312,13,82,81,80,191]];

// tampilan 3D
const box = $('view'), renderer = new THREE.WebGLRenderer({antialias:true, alpha:true});
renderer.setPixelRatio(devicePixelRatio); renderer.setSize(box.clientWidth, box.clientHeight); box.append(renderer.domElement);
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, box.clientWidth/box.clientHeight, .1, 50);
cam.position.set(0,0,6);
const orbit = new OrbitControls(cam, renderer.domElement); orbit.target.set(0,0,-.4);
renderer.setAnimationLoop(() => { orbit.update(); renderer.render(scene, cam); });
let head;

for (const k of ['front','left','right','back']) $(k).onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const bmp = await createImageBitmap(f, {imageOrientation:'from-image'});
    const s = Math.min(1, 1024/Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = bmp.width*s; c.height = bmp.height*s;
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    photos[k] = c; $('l-'+k).classList.add('ok');
    $('make').disabled = !photos.front;
  } catch { say('Foto tidak bisa dibuka. Coba JPG atau PNG.'); }
};

let detector;
async function detect(canvas) {
  detector ??= await FaceLandmarker.createFromOptions(
    await FilesetResolver.forVisionTasks('./vendor/wasm'),
    {baseOptions:{modelAssetPath:'./vendor/face.task'}, runningMode:'IMAGE', numFaces:1});
  return detector.detect(canvas).faceLandmarks[0];
}

// luruskan titik wajah: rotasi kepala dibuang, lebar wajah = 1
function align(lm, c) {
  const p = lm.map(q => new THREE.Vector3(q.x*c.width, -q.y*c.height, -q.z*c.width));
  const mid = p[234].clone().add(p[454]).multiplyScalar(.5);
  const x = p[454].clone().sub(p[234]), w = x.length(); x.normalize();
  const y = p[10].clone().sub(p[152]); y.addScaledVector(x, -y.dot(x)).normalize();
  const z = x.clone().cross(y);
  return p.map(v => { const d = v.sub(mid); return new THREE.Vector3(d.dot(x), d.dot(y), d.dot(z)).divideScalar(w); });
}

function pixel(c, u, v) {
  const d = c.getContext('2d').getImageData(Math.max(0, u*c.width-4), Math.max(0, v*c.height-4), 8, 8).data;
  const s = [0,0,0]; for (let i=0;i<d.length;i+=4) for (let j=0;j<3;j++) s[j] += d[i+j];
  return new THREE.Color().setRGB(...s.map(n => n/(d.length/4)/255), THREE.SRGBColorSpace);
}

function faceMesh(pts, lm) {
  const e = FaceLandmarker.FACE_LANDMARKS_TESSELATION, idx = [];
  for (let i=0;i<e.length;i+=3) idx.push(...new Set([e[i],e[i+1],e[i+2]].flatMap(a => [a.start,a.end])));
  for (const r of HOLES) for (let i=1;i<r.length-1;i++) idx.push(r[0], r[i], r[i+1]);
  const g = new THREE.BufferGeometry().setFromPoints(pts);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(lm.flatMap(q => [q.x,q.y]), 2));
  g.setIndex(idx); g.computeVertexNormals();
  const map = new THREE.CanvasTexture(photos.front); map.flipY = false; map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({map, side:THREE.DoubleSide}));
}

// tengkorak: cincin dari tepi wajah menuju belakang kepala
function skull(pts, lm, hair) {
  const N = 14, n = OVAL.length, pos = [], col = [], idx = [];
  const cy = (pts[10].y + pts[152].y)/2;
  for (let t=0;t<=N;t++) {
    const k = t/N, a = k*Math.PI/2;
    for (const i of OVAL) {
      const p = pts[i], up = p.y > cy, s = Math.cos(a)*(1 + (up ? .4 : .08)*Math.sin(k*Math.PI));
      pos.push(p.x*s, cy + (p.y-cy)*s, p.z - 1.15*Math.sin(a));
      const skin = pixel(photos.front, lm[i].x*.93 + lm[4].x*.07, lm[i].y*.93 + lm[4].y*.07);
      const mix = up ? Math.min(1, k*6) : Math.min(1, Math.max(0, k*3-1));
      col.push(...skin.lerp(hair, mix).toArray());
    }
  }
  for (let t=0;t<N;t++) for (let i=0;i<n;i++) {
    const a = t*n+i, b = t*n+(i+1)%n;
    idx.push(a, a+n, b, b, a+n, b+n);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col,3));
  g.setIndex(idx); g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({vertexColors:true, side:THREE.DoubleSide}));
}

$('make').onclick = async () => {
  $('make').disabled = true; say('Membaca wajah…');
  try {
    const lm = await detect(photos.front);
    if (!lm) return say('Wajah tidak terdeteksi di foto depan. Pakai foto yang lebih terang.');
    const sets = [[align(lm, photos.front), 2]], skipped = [];
    for (const k of ['left','right']) if (photos[k]) {
      const m = await detect(photos[k]);
      m ? sets.push([align(m, photos[k]), 1]) : skipped.push(k);
    }
    const total = sets.reduce((s,a) => s+a[1], 0);
    const pts = sets[0][0].map((_,i) => {
      const v = new THREE.Vector3(); for (const [p,w] of sets) v.addScaledVector(p[i], w/total); return v; });
    const hair = photos.back ? pixel(photos.back, .5, .35)
      : pixel(photos.front, lm[10].x, Math.max(0, lm[10].y - (lm[152].y-lm[10].y)*.12));
    if (head) scene.remove(head);
    head = new THREE.Group();
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(.28,.34,.7,32,1,true),
      new THREE.MeshBasicMaterial({color:pixel(photos.front, lm[152].x, lm[152].y-.02), side:THREE.DoubleSide}));
    neck.position.set(0, pts[152].y - .15, -.65);
    head.add(faceMesh(pts, lm), skull(pts, lm, hair), neck);
    scene.add(head); $('save').disabled = false;
    say('Selesai. Geser untuk memutar.' + (skipped.length ? ' Sebagian foto ¾ tidak terbaca.' : ''));
  } catch (err) { say('Gagal memproses: ' + err.message); }
  finally { $('make').disabled = false; }
};

$('save').onclick = async () => {
  try {
    say('Menyimpan…');
    const buf = await new GLTFExporter().parseAsync(head, {binary:true});
    const data = await new Promise(res => { const r = new FileReader();
      r.onload = () => res(r.result.split(',')[1]); r.readAsDataURL(new Blob([buf])); });
    const {Filesystem, Share} = window.Capacitor.Plugins;
    const {uri} = await Filesystem.writeFile({path:'kepala.glb', data, directory:'CACHE'});
    await Share.share({title:'kepala.glb', files:[uri]});
    say('GLB siap.');
  } catch (err) { say('GLB belum tersimpan: ' + err.message); }
};
