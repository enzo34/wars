// =====================================================================
//  Æonfall 2 — rendu 3D en cel shading (style animé), sur un seul axe.
//  Le gameplay (G, step, ia…) est inchangé : ce module ne fait que dessiner l'état du jeu.
//  Tous les modèles sont construits ici, en code, à partir de formes simples.
// =====================================================================
"use strict";
const R3D = (() => {
  const T = THREE;
  let renderer = null, scene, camera, sun, hemi, amb, rim, skyMat, sky, starPts, sunSpr, moonSpr, ground, groundMat, fogC;
  let envKey = "", envGroup = null, cloudGroup = null, ambGroup = null, ambAnim = [];
  const ready = () => !!renderer;

  // ---------------- matériaux cel shading ----------------
  const RAMP = (() => { const d = new Uint8Array([90, 90, 90, 255, 170, 170, 170, 255, 255, 255, 255, 255]);
    const t = new T.DataTexture(d, 3, 1, T.RGBAFormat); t.minFilter = t.magFilter = T.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true; return t; })();
  // ombrage façon animé : deux tons francs, ombre teintée (violet-bleu), liseré lumineux sur les bords, reflet en bande (cheveux, métal)
  const AU = {uLight: {value: new T.Color(1, 1, 1)}, uShadow: {value: new T.Color(0.62, 0.56, 0.78)}, uRimCol: {value: new T.Color(1, 0.95, 0.88)}, uSunI: {value: 1}};
  const ANIME_FRAG = `
    vec3 Vd = normalize(vViewPosition);
    float dl = dot(reflectedLight.directDiffuse, vec3(0.299,0.587,0.114)) / max(0.0005, dot(diffuseColor.rgb, vec3(0.299,0.587,0.114)) * uSunI);
    float band = smoothstep(0.3, 0.38, dl);
    vec3 col = mix(diffuseColor.rgb * uShadow, diffuseColor.rgb * uLight, band);
    float fr = 1.0 - clamp(dot(normal, Vd), 0.0, 1.0);
    col += uRimCol * smoothstep(0.62, 0.8, fr) * uRim * (0.35 + 0.65*band);
    #if NUM_DIR_LIGHTS > 0
      vec3 Hh = normalize(directionalLights[0].direction + Vd);
      col += uRimCol * smoothstep(0.985, 0.99, dot(normal, Hh)) * uSpec * band;
    #endif
    vec3 outgoingLight = col + totalEmissiveRadiance;`;
  const MATS = new Map();
  function toon(color, o = {}){
    const key = "t" + color + (o.em || "") + (o.ei || "") + (o.spec || "") + (o.map ? o.map.uuid : "") + (o.rim ?? "");
    let m = MATS.get(key); if(m) return m;
    m = new T.MeshToonMaterial({color: new T.Color(color), gradientMap: RAMP, map: o.map || null});
    if(o.em){ m.emissive = new T.Color(o.em); m.emissiveIntensity = o.ei || 1; }
    const rimV = o.rim ?? 0.55, specV = o.spec || 0;
    m.onBeforeCompile = sh => { Object.assign(sh.uniforms, AU, {uRim: {value: rimV}, uSpec: {value: specV}});
      sh.fragmentShader = "uniform vec3 uLight; uniform vec3 uShadow; uniform vec3 uRimCol; uniform float uSunI; uniform float uRim; uniform float uSpec;\n" +
        sh.fragmentShader.replace("vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;", ANIME_FRAG); };
    m.customProgramCacheKey = () => "anime";
    MATS.set(key, m); return m;
  }
  function glowMat(color){ const key = "g" + color; let m = MATS.get(key); if(m) return m;
    m = new T.MeshBasicMaterial({color: new T.Color(color)}); m.userData.glow = true; MATS.set(key, m); return m; }
  const OUTLINE = new T.ShaderMaterial({side: T.BackSide, uniforms: {uO: {value: 0.0032}, col: {value: new T.Color(0x140f1c)}},
    vertexShader: "attribute vec3 onormal; uniform float uO; void main(){ vec4 p = projectionMatrix*modelViewMatrix*vec4(position,1.0); vec3 n = normalize(normalMatrix*onormal); vec2 d = n.xy; float l = length(d); if(l > 1e-4) p.xy += d/l*uO*p.w; gl_Position = p; }",
    fragmentShader: "uniform vec3 col; void main(){ gl_FragColor = vec4(col,1.0); }"});
  const FLASH = new T.MeshBasicMaterial({color: 0xffffff});

  // ---------------- géométries partagées ----------------
  const GEO = new Map();
  const geo = (k, f) => { let g = GEO.get(k); if(!g){ g = f(); GEO.set(k, g); } return g; };
  const gBox = () => geo("box", () => new T.BoxGeometry(1, 1, 1));
  const gSph = (n = 10) => geo("sph" + n, () => new T.SphereGeometry(0.5, n, Math.max(6, n*0.7|0)));
  const gCyl = (rt = 1, n = 10) => geo("cyl" + rt + "_" + n, () => new T.CylinderGeometry(0.5*rt, 0.5, 1, n));
  const gCone = (n = 8) => geo("cone" + n, () => new T.ConeGeometry(0.5, 1, n));
  const gTor = () => geo("tor", () => new T.TorusGeometry(0.5, 0.12, 6, 16));
  const gIco = () => geo("ico", () => new T.IcosahedronGeometry(0.5, 0));

  // brique de base : un maillage placé dans un groupe parent
  function part(parent, g, mat, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0){
    const m = new T.Mesh(g, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.rotation.set(rx, ry, rz); parent.add(m); return m; }
  const box  = (p, mat, x, y, z, w, h, d, rx, ry, rz) => part(p, gBox(), mat, x, y, z, w, h, d, rx, ry, rz);
  const ball = (p, mat, x, y, z, w, h, d, n) => part(p, gSph(n || 10), mat, x, y, z, w, h ?? w, d ?? w);
  const cyl  = (p, mat, x, y, z, r, h, rt, rz, rx, n) => part(p, gCyl(rt ?? 1, n || 10), mat, x, y, z, r*2, h, r*2, rx || 0, 0, rz || 0);
  const cone = (p, mat, x, y, z, r, h, rz, rx, n) => part(p, gCone(n || 8), mat, x, y, z, r*2, h, r*2, rx || 0, 0, rz || 0);
  function pivot(parent, name, x = 0, y = 0, z = 0){ const g = new T.Group(); g.name = name; g.position.set(x, y, z); parent.add(g); return g; }

  // fusion des maillages d'un même groupe par matériau (moins d'appels de dessin) + contour
  function withONormal(g){ if(g.userData.smoothN){ g.setAttribute("onormal", g.attributes.normal.clone()); return g; } const p = g.attributes.position, n = new Float32Array(p.count*3), v = new T.Vector3();
    for(let i = 0; i < p.count; i++){ v.set(p.getX(i), p.getY(i), p.getZ(i)); if(v.lengthSq() < 1e-8) v.set(0, 1, 0); v.normalize(); n[i*3] = v.x; n[i*3+1] = v.y; n[i*3+2] = v.z; }
    g.setAttribute("onormal", new T.BufferAttribute(n, 3)); return g; }
  function mergeGroup(group){
    const byMat = new Map(), keep = [];
    for(const c of group.children){
      if(c.isMesh && !c.name && !c.userData.keep) (byMat.get(c.material) || byMat.set(c.material, []).get(c.material)).push(c);
      else keep.push(c);
    }
    for(const c of keep) if(c.isGroup || (c.isMesh && c.name)) mergeGroup(c);
    for(const [mat, list] of byMat){
      if(list.length === 1 && !mat.userData.glow){ addOutline(list[0]); continue; }
      let n = 0; const parts = [];
      for(const m of list){ m.updateMatrix(); let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone(); withONormal(g);
        const on = g.attributes.onormal; g.deleteAttribute("onormal"); g.applyMatrix4(m.matrix);
        const nm = new T.Matrix3().getNormalMatrix(m.matrix), v = new T.Vector3(), oa = new Float32Array(on.count*3);
        for(let i = 0; i < on.count; i++){ v.set(on.getX(i), on.getY(i), on.getZ(i)).applyMatrix3(nm).normalize(); oa[i*3] = v.x; oa[i*3+1] = v.y; oa[i*3+2] = v.z; }
        g.setAttribute("onormal", new T.BufferAttribute(oa, 3)); parts.push(g); n += g.attributes.position.count; group.remove(m); }
      const pos = new Float32Array(n*3), nor = new Float32Array(n*3), onr = new Float32Array(n*3), useUv = !!mat.map, uv = useUv ? new Float32Array(n*2) : null; let o = 0;
      for(const g of parts){ pos.set(g.attributes.position.array, o*3); nor.set(g.attributes.normal.array, o*3); onr.set(g.attributes.onormal.array, o*3); if(useUv && g.attributes.uv) uv.set(g.attributes.uv.array, o*2); o += g.attributes.position.count; g.dispose(); }
      const bg = new T.BufferGeometry(); bg.setAttribute("position", new T.BufferAttribute(pos, 3)); bg.setAttribute("normal", new T.BufferAttribute(nor, 3)); bg.setAttribute("onormal", new T.BufferAttribute(onr, 3)); if(useUv) bg.setAttribute("uv", new T.BufferAttribute(uv, 2)); bg.computeBoundingSphere();
      const mm = new T.Mesh(bg, mat); group.add(mm); if(!mat.userData.glow) addOutline(mm);
    }
  }
  function addOutline(m){ if(m.userData.ol) return; if(!m.geometry.attributes.onormal){ m.geometry = withONormal(m.geometry.clone()); } const o = new T.Mesh(m.geometry, OUTLINE); o.position.copy(m.position); o.rotation.copy(m.rotation); o.scale.copy(m.scale); o.userData.ol = true; o.castShadow = false; m.userData.ol = true; m.parent.add(o); }

  // ---------------- couleurs ----------------
  const C = (h) => new T.Color(h);
  const hex = c => "#" + C(c).getHexString();
  const shade = (h, k) => { const c = C(h); c.multiplyScalar(k); return hex(c); };
  const lerpC = (a, b, t) => hex(C(a).lerp(C(b), t));
  const SKIN = ["#f1c7a5", "#e8b48f", "#c98d64", "#8d5a3b"];

  // ===================================================================
  //  SCULPTURE : volumes de révolution, mèches et tubes effilés, visage peint
  // ===================================================================
  // profil [[rayon, y], …] tourné autour de Y ; sx/sz : écrasement (profondeur / largeur) ; arc partiel possible
  function latheG(prof, seg = 16, sx = 1, sz = 1, phiS = 0, phiL = Math.PI*2){
    const g = new T.LatheGeometry(prof.map(([r, y]) => new T.Vector2(Math.max(0.0005, r), y)), seg, phiS, phiL);
    g.scale(sx, 1, sz); g.computeVertexNormals(); g.userData.smoothN = true; return g; }
  // tube effilé le long d'une courbe (mèches, cordons, membres courbés)
  function tubeG(pts, r0, r1 = r0*0.2, seg = 14, rad = 6){
    const curve = new T.CatmullRomCurve3(pts.map(p => new T.Vector3(...p))), fr = curve.computeFrenetFrames(seg, false);
    const pos = [], nor = [], idx = [];
    for(let i = 0; i <= seg; i++){ const t = i/seg, c = curve.getPointAt(t), r = r0 + (r1 - r0)*Math.pow(t, 1.3), N = fr.normals[i], B = fr.binormals[i];
      for(let j = 0; j <= rad; j++){ const a = j/rad*Math.PI*2, nx = Math.cos(a)*N.x + Math.sin(a)*B.x, ny = Math.cos(a)*N.y + Math.sin(a)*B.y, nz = Math.cos(a)*N.z + Math.sin(a)*B.z;
        pos.push(c.x + nx*r, c.y + ny*r, c.z + nz*r); nor.push(nx, ny, nz); } }
    for(let i = 0; i < seg; i++) for(let j = 0; j < rad; j++){ const a = i*(rad + 1) + j, b = a + rad + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
    const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new T.Float32BufferAttribute(nor, 3)); g.setIndex(idx); g.userData.smoothN = true; return g; }
  const mesh = (p, g, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => { const m = new T.Mesh(g, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); p.add(m); return m; };
  // tête façon animé : menton fin, joues arrondies, visage peint (grands yeux, sourcils, bouche)
  const FACES = new Map();
  function faceTex(skin, iris, brow, fem){
    const key = skin + iris + brow + fem; let t = FACES.get(key); if(t) return t;
    const c = document.createElement("canvas"); c.width = 512; c.height = 256; const x = c.getContext("2d");
    x.fillStyle = skin; x.fillRect(0, 0, 512, 256);
    for(const dz of [-17, 17]){ const ex = 256 + dz, ey = 142;
      x.fillStyle = "#fff"; x.beginPath(); x.ellipse(ex, ey, 7, 10, 0, 0, 7); x.fill();
      const g = x.createLinearGradient(0, ey - 9, 0, ey + 9); g.addColorStop(0, shade(iris, 0.45)); g.addColorStop(0.55, iris); g.addColorStop(1, lerpC(iris, "#ffffff", 0.45));
      x.fillStyle = g; x.beginPath(); x.ellipse(ex + (dz < 0 ? 1 : -1), ey + 1, 5.6, 8.6, 0, 0, 7); x.fill();
      x.fillStyle = "#120a14"; x.beginPath(); x.ellipse(ex + (dz < 0 ? 1 : -1), ey + 1, 2.4, 4.2, 0, 0, 7); x.fill();
      x.fillStyle = "#fff"; x.beginPath(); x.arc(ex - 1.5, ey - 3, 1.9, 0, 7); x.fill(); x.beginPath(); x.arc(ex + 2, ey + 4, 0.9, 0, 7); x.fill();
      x.strokeStyle = "#1a1020"; x.lineWidth = 2.6; x.beginPath(); x.ellipse(ex, ey + 1, 8, 10.5, 0, Math.PI*1.08, Math.PI*1.92); x.stroke();   // cils
      if(fem){ x.lineWidth = 1.4; x.beginPath(); x.moveTo(ex + (dz < 0 ? -8 : 8), ey - 6); x.lineTo(ex + (dz < 0 ? -11 : 11), ey - 9); x.stroke(); }
      x.strokeStyle = brow; x.lineWidth = 2; x.beginPath(); x.moveTo(ex - 7, ey - 16); x.quadraticCurveTo(ex, ey - 19, ex + 7, ey - 16); x.stroke();
      x.fillStyle = "rgba(255,120,130,.25)"; x.beginPath(); x.ellipse(ex + (dz < 0 ? -2 : 2), ey + 15, 6, 2.5, 0, 0, 7); x.fill(); }
    x.strokeStyle = "#7a3a3a"; x.lineWidth = 1.6; x.beginPath(); x.moveTo(252, 178); x.quadraticCurveTo(256, 180, 260, 178); x.stroke();
    t = new T.CanvasTexture(c); t.anisotropy = 4; FACES.set(key, t); return t;
  }
  function headG(){ return geo("animeHead", () => { const g = new T.SphereGeometry(0.5, 28, 20), p = g.attributes.position;
    for(let i = 0; i < p.count; i++){ let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if(y < 0){ const k = Math.pow(-y/0.5, 1.6); x *= 1 - 0.22*k; z *= 1 - 0.38*k; if(x > 0) x += 0.06*k*(x/0.5); y *= 1 + 0.12*k; }   // mâchoire fine, menton en avant
      if(x < 0) x *= 1.08;                                                                                                          // crâne
      p.setXYZ(i, x, y, z); }
    g.computeVertexNormals(); g.userData.smoothN = true; return g; }); }
  function batWingG(){ return geo("batwing", () => { const sh = new T.Shape(); sh.moveTo(0, 0); sh.lineTo(-0.08, 0.16); sh.lineTo(-0.2, 0.24); sh.lineTo(-0.36, 0.2);
    sh.quadraticCurveTo(-0.3, 0.1, -0.32, 0.02); sh.quadraticCurveTo(-0.24, 0.06, -0.2, -0.04); sh.quadraticCurveTo(-0.13, 0.02, -0.1, -0.08); sh.quadraticCurveTo(-0.05, -0.02, 0, 0);
    const g = new T.ExtrudeGeometry(sh, {depth: 0.008, bevelEnabled: false, curveSegments: 6}); g.translate(0, 0, -0.004); g.computeVertexNormals(); return g; }); }
  function kiteShieldG(){ return geo("kite", () => { const sh = new T.Shape(); sh.moveTo(0, 0.2); sh.quadraticCurveTo(0.13, 0.2, 0.14, 0.08); sh.quadraticCurveTo(0.12, -0.12, 0, -0.26); sh.quadraticCurveTo(-0.12, -0.12, -0.14, 0.08); sh.quadraticCurveTo(-0.13, 0.2, 0, 0.2);
    const g = new T.ExtrudeGeometry(sh, {depth: 0.02, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.012, bevelSegments: 2, curveSegments: 10}); g.translate(0, 0, -0.01); g.computeVertexNormals(); return g; }); }

  // ---- personnage sculpté façon animé (référence : fantassine du Moyen Âge) ----
  function animeKnight(o){
    const root = new T.Group(), body = pivot(root, "body", 0, 0.5, 0);
    const skin = toon(o.skin || "#f6d3bd", {rim: 0.4}), suit = toon(o.suit || "#2b2a3d"), steel = toon(o.steel || "#d9dce6", {spec: 0.9, rim: 0.7}), steelD = toon(shade(o.steel || "#d9dce6", 0.62), {spec: 0.6});
    const gold = toon("#d8b25a", {spec: 1}), team = toon(o.team || "#3b82f6"), teamD = toon(shade(o.team || "#3b82f6", 0.55)), leather = toon("#5a3b2c"), hairM = toon(o.hair || "#e8e6f2", {spec: 0.8, rim: 0.6});
    // jambes : cuisse galbée, genouillère, botte à revers
    for(const [nm, z] of [["legR", -0.06], ["legL", 0.06]]){
      const L = pivot(root, nm, 0, 0.5, z);
      mesh(L, latheG([[0.04, -0.26], [0.052, -0.18], [0.06, -0.06], [0.058, 0.0]], 14, 0.95, 1), suit);
      mesh(L, latheG([[0.05, -0.12], [0.064, -0.06], [0.066, 0.02], [0.05, 0.03]], 14, 1, 1, Math.PI*0.5, Math.PI), steel);      // cuissard (avant)
      const sh = pivot(L, nm + "2", 0, -0.26, 0);
      ball(sh, steel, 0.025, 0.0, 0, 0.07, 0.065, 0.07, 12);                                                                       // genouillère
      mesh(sh, latheG([[0.036, -0.2], [0.042, -0.12], [0.046, -0.03], [0.04, 0.0]], 14), suit);
      mesh(sh, latheG([[0.034, -0.235], [0.038, -0.17], [0.042, -0.09], [0.05, -0.06], [0.048, -0.045]], 14, 1.05, 1), steelD);   // botte à revers
      ball(sh, steelD, 0.032, -0.228, 0, 0.1, 0.04, 0.066, 10);                                                                     // pied
    }
    // buste : bassin, taille fine, poitrine, épaules
    const tor = pivot(body, "torso", 0, 0, 0);
    mesh(tor, latheG([[0.11, -0.02], [0.122, 0.03], [0.1, 0.12], [0.108, 0.2], [0.122, 0.26], [0.12, 0.31], [0.07, 0.35], [0.035, 0.37]], 18, 0.72, 1), suit);
    mesh(tor, latheG([[0.104, 0.15], [0.116, 0.2], [0.13, 0.26], [0.128, 0.31], [0.09, 0.345]], 18, 0.8, 1.02, Math.PI*0.42, Math.PI*1.16), steel);   // plastron
    mesh(tor, tubeG([[0.06, 0.27, -0.09], [0.098, 0.25, 0], [0.06, 0.27, 0.09]], 0.008, 0.008, 10, 5), gold);                        // liseré doré
    part(tor, gTor(), leather, 0, 0.055, 0, 0.235, 0.25, 0.13, Math.PI/2); box(tor, gold, 0.088, 0.055, 0, 0.012, 0.04, 0.05);          // ceinture + boucle
    // tabard aux couleurs du camp (devant) et pans de jupe
    mesh(tor, latheG([[0.115, 0.05], [0.13, -0.05], [0.15, -0.2]], 16, 0.78, 1.02, Math.PI*0.38, Math.PI*0.44), team);
    mesh(tor, latheG([[0.117, 0.05], [0.14, -0.05], [0.165, -0.17]], 16, 0.8, 1.04, Math.PI*1.1, Math.PI*0.8), teamD);
    mesh(tor, tubeG([[0.118, 0.04, -0.05], [0.14, -0.08, 0], [0.118, 0.04, 0.05]], 0.006, 0.006, 8, 4), gold);
    // épaulières en lamelles
    for(const z of [-1, 1]){ for(let i = 0; i < 3; i++) mesh(tor, latheG([[0.075 - i*0.01, -0.02], [0.08 - i*0.01, 0.0], [0.06 - i*0.012, 0.03], [0.001, 0.045 - i*0.006]], 14, 1, 1), i ? steelD : steel, -0.005, 0.32 - i*0.028, z*(0.145 + i*0.005), z*0.35, 0, 0); }
    // cape (dos), ondule pendant la marche
    const cp = pivot(tor, "cape", -0.06, 0.33, 0);
    mesh(cp, latheG([[0.1, 0.0], [0.15, -0.15], [0.2, -0.38], [0.23, -0.6]], 18, 0.55, 1.1, Math.PI*0.62, Math.PI*0.76), team);
    mesh(cp, latheG([[0.098, 0.0], [0.148, -0.15], [0.198, -0.38], [0.228, -0.6]], 18, 0.53, 1.08, Math.PI*0.62, Math.PI*0.76), teamD).material = teamD;
    mesh(cp, tubeG([[0, 0.01, -0.11], [0.03, 0.02, 0], [0, 0.01, 0.11]], 0.012, 0.012, 10, 6), gold);
    // tête, cou
    cyl(tor, skin, 0.005, 0.38, 0, 0.032, 0.07, 1, 0, 0, 10);
    const hd = pivot(tor, "head", 0.012, 0.41, 0);
    const face = toon("#ffffff", {map: faceTex(o.skin || "#f6d3bd", o.iris || "#4f7cff", o.brow || "#9a95b0", true), rim: 0.35});
    mesh(hd, headG(), face, 0.0, 0.085, 0).scale.set(0.155, 0.175, 0.15);
    ball(hd, skin, 0.002, 0.08, -0.075, 0.02, 0.035, 0.012, 8); ball(hd, skin, 0.002, 0.08, 0.075, 0.02, 0.035, 0.012, 8);              // oreilles
    // chevelure : calotte, frange en mèches, mèches latérales, queue de cheval
    mesh(hd, new T.SphereGeometry(0.087, 20, 14, 0, Math.PI*2, 0, Math.PI*0.42), hairM, -0.005, 0.098, 0);
    mesh(hd, new T.SphereGeometry(0.088, 20, 14, Math.PI*1.25, Math.PI*1.5, Math.PI*0.3, Math.PI*0.45), hairM, -0.008, 0.092, 0);
    for(let i = 0; i < 7; i++){ const z = -0.06 + i*0.02, L = 0.05 + (i % 3)*0.01;
      mesh(hd, tubeG([[0.02, 0.17, z*0.8], [0.075, 0.15, z], [0.085, 0.13 - L*0.4, z*1.05], [0.08, 0.15 - L, z*1.1]], 0.016, 0.002, 10, 6), hairM); }
    for(const sd of [-1, 1]) mesh(hd, tubeG([[0.03, 0.15, sd*0.075], [0.06, 0.1, sd*0.088], [0.065, 0.02, sd*0.085], [0.05, -0.05, sd*0.07]], 0.018, 0.003, 12, 6), hairM);
    for(let i = 0; i < 5; i++){ const z = -0.05 + i*0.025; mesh(hd, tubeG([[-0.04, 0.15, z], [-0.085, 0.09, z*1.2], [-0.09, 0.0, z*1.1], [-0.07, -0.06, z]], 0.02, 0.004, 12, 6), hairM); }
    const pony = pivot(hd, "pony", -0.07, 0.15, 0);
    ball(pony, toon("#b5303a"), 0, 0, 0, 0.035, 0.03, 0.05, 8);                                                                     // ruban
    mesh(pony, tubeG([[0, 0, 0], [-0.06, -0.02, 0], [-0.1, -0.12, 0.01], [-0.09, -0.26, 0], [-0.07, -0.34, -0.01]], 0.034, 0.004, 16, 8), hairM);
    // diadème
    mesh(hd, tubeG([[0.045, 0.165, -0.07], [0.09, 0.15, 0], [0.045, 0.165, 0.07]], 0.006, 0.006, 10, 5), gold); ball(hd, glowMat("#7dd3fc"), 0.092, 0.15, 0, 0.014);
    // bras : épaule, coude, gantelet, main
    for(const [nm, z] of [["armB", -0.15], ["armF", 0.15]]){
      const A = pivot(tor, nm, 0, 0.31, z);
      mesh(A, latheG([[0.03, -0.2], [0.036, -0.12], [0.04, -0.04], [0.035, 0.0]], 12), suit);
      const fa = pivot(A, nm + "2", 0, -0.2, 0);
      ball(fa, steel, 0, 0, 0, 0.055, 0.05, 0.055, 10);
      mesh(fa, latheG([[0.034, -0.14], [0.044, -0.11], [0.04, -0.04], [0.032, 0.0]], 12), steel);                                  // gantelet évasé
      ball(fa, steelD, 0.005, -0.165, 0, 0.05, 0.055, 0.045, 10); cyl(fa, steelD, 0.02, -0.155, z > 0 ? -0.02 : 0.02, 0.008, 0.035, 1, -0.6);   // main + pouce
      if(nm === "armF"){ const w = pivot(fa, "weapon", 0.005, -0.165, 0);
        box(w, steel, 0, -0.27, 0, 0.012, 0.42, 0.045); box(w, toon("#f8fafc", {spec: 1}), 0, -0.27, 0, 0.004, 0.4, 0.05);              // lame + fil
        cone(w, steel, 0, -0.5, 0, 0.022, 0.05, Math.PI, 0, 4);
        mesh(w, tubeG([[0, -0.05, -0.07], [0, -0.035, 0], [0, -0.05, 0.07]], 0.01, 0.006, 8, 6), gold);                              // garde
        cyl(w, leather, 0, 0.0, 0, 0.011, 0.08); ball(w, glowMat("#7dd3fc"), 0, 0.05, 0, 0.022); }
      else { const shp = mesh(fa, kiteShieldG(), team, 0.02, -0.11, -0.03, 0, Math.PI/2, 0); shp.scale.setScalar(0.85);
        const rimS = mesh(fa, kiteShieldG(), steel, 0.02, -0.11, -0.032, 0, Math.PI/2, 0); rimS.scale.set(0.92, 0.92, 0.6);
        mesh(fa, tubeG([[0.022, -0.04, 0], [0.022, -0.18, 0]], 0.008, 0.008, 4, 5), gold, 0, 0, 0.012); }
    }
    root.userData.kind = "biped"; return root;
  }

  // ===================================================================
  //  MODÈLES — tous orientés vers +X, hauteur normalisée ≈ 1
  // ===================================================================
  // ---- humanoïde sculpté façon animé (toutes les races) ----
  // o : skin, cloth, pants, armor, team, outfit (tribal|armor|coat|uniform|robe|suit|rags|fur|stone), head (human|wolf|fish|robot|skull),
  //     hair, hairStyle (short|pony|long|wild|none), iris, fem, helm, weapon, weapon2, shield, cape, pack, bulk, hunch, claws, tail, wings, horns, digitigrade, eyes, glow
  function humanoid(o){
    const root = new T.Group(), body = pivot(root, "body", 0, 0.5, 0), W = o.bulk || 1, hunch = o.hunch || 0;
    const skinC = o.skin || "#f6d3bd", skin = toon(skinC, {rim: 0.4});
    const cloth = toon(o.cloth || "#2b2a3d"), pants = toon(o.pants || shade(o.cloth || "#2b2a3d", 0.7));
    const arm = o.armor ? toon(o.armor, {spec: 0.8, rim: 0.7}) : null, armD = o.armor ? toon(shade(o.armor, 0.65), {spec: 0.5}) : null;
    const team = toon(o.team || "#3b82f6"), teamD = toon(shade(o.team || "#3b82f6", 0.55)), gold = toon(o.trim || "#d8b25a", {spec: 1}), leather = toon(o.leather || "#5a3b2c");
    const bootM = toon(o.boots || (arm && o.outfit === "armor" ? shade(o.armor, 0.65) : "#2e2420"), {spec: arm ? 0.5 : 0});
    const out = o.outfit || (o.armor ? "armor" : "uniform"), fur = o.fur ? toon(o.fur, {rim: 0.6}) : null;
    const glow = o.glow ? glowMat(o.glow) : null;
    // jambes
    for(const [nm, z] of [["legR", -0.062*W], ["legL", 0.062*W]]){
      const L = pivot(root, nm, 0, 0.5, z);
      mesh(L, latheG([[0.04*W, -0.26], [0.052*W, -0.18], [0.062*W, -0.06], [0.06*W, 0.0]], 12, 0.95, 1), out === "fur" || out === "stone" ? (fur || cloth) : pants);
      if(arm && (out === "armor" || out === "suit")) mesh(L, latheG([[0.05*W, -0.12], [0.065*W, -0.06], [0.067*W, 0.02], [0.05*W, 0.03]], 12, 1, 1, Math.PI*0.5, Math.PI), arm);
      const sh = pivot(L, nm + "2", 0, -0.26, 0);
      if(arm && out !== "coat") ball(sh, arm, 0.022, 0, 0, 0.064*W, 0.06, 0.064*W, 10);
      mesh(sh, latheG([[0.035*W, -0.2], [0.042*W, -0.12], [0.046*W, -0.03], [0.04*W, 0.0]], 12), out === "fur" || out === "stone" ? (fur || cloth) : pants);
      if(o.claws && !o.boots && (out === "fur" || out === "stone" || out === "rags")){ ball(sh, fur || skin, 0.03, -0.215, 0, 0.11*W, 0.045, 0.07*W, 8); for(const dz of [-0.02, 0, 0.02]) cone(sh, toon("#ece6da"), 0.09, -0.225, dz*W, 0.008, 0.04, -Math.PI/2, 0, 4); }
      else { mesh(sh, latheG([[0.034*W, -0.235], [0.038*W, -0.17], [0.042*W, -0.1], [0.05*W, -0.07], [0.048*W, -0.055]], 12, 1.05, 1), bootM); ball(sh, bootM, 0.032, -0.228, 0, 0.1*W, 0.04, 0.066*W, 10); }
      if(o.digitigrade) sh.rotation.z = 0.2;
    }
    // buste
    const tor = pivot(body, "torso", 0, 0, 0); tor.rotation.z = -hunch;
    const torM = out === "fur" || out === "stone" ? (fur || cloth) : out === "tribal" || out === "rags" ? skin : cloth;
    mesh(tor, latheG([[0.11*W, -0.02], [0.122*W, 0.03], [0.1*W, 0.12], [0.11*W, 0.2], [0.126*W, 0.26], [0.124*W, 0.31], [0.072*W, 0.35], [0.035, 0.37]], 16, 0.74, 1), torM);
    part(tor, gTor(), leather, 0, 0.055, 0, 0.235*W, 0.25*W, 0.13, Math.PI/2); box(tor, gold, 0.088*W, 0.055, 0, 0.012, 0.04, 0.05);   // ceinture
    if(out === "tribal"){ mesh(tor, latheG([[0.118*W, 0.06], [0.14*W, -0.04], [0.15*W, -0.13]], 12, 0.82, 1.04), toon("#8a6a4a")); mesh(tor, tubeG([[0.08*W, 0.3, -0.09*W], [0.1*W, 0.18, 0], [0.06*W, 0.06, 0.1*W]], 0.018, 0.018, 10, 5), toon("#a07850")); }
    if(out === "rags"){ mesh(tor, latheG([[0.112*W, 0.08], [0.13*W, -0.04], [0.14*W, -0.12]], 10, 0.8, 1.04), cloth); for(let i = 0; i < 5; i++) cone(tor, cloth, -0.06 + i*0.03, -0.12, (i % 2 ? 1 : -1)*0.08*W, 0.03, 0.08, Math.PI, 0, 4); }
    if(out === "robe"){ mesh(tor, latheG([[0.115*W, 0.06], [0.14*W, -0.1], [0.17*W, -0.3], [0.2*W, -0.46]], 16, 0.82, 1.05), cloth); mesh(tor, tubeG([[0.09*W, 0.33, -0.08*W], [0.11*W, 0.2, 0], [0.09*W, 0.33, 0.08*W]], 0.012, 0.012, 10, 5), gold); }
    if(out === "coat" || out === "uniform"){ mesh(tor, latheG([[0.117*W, 0.05], [0.135*W, -0.05], [0.15*W, out === "coat" ? -0.26 : -0.14]], 14, 0.8, 1.04, Math.PI*1.05, Math.PI*0.9), cloth);   // pans de veste
      for(let i = 0; i < 3; i++) ball(tor, gold, 0.085*W, 0.12 + i*0.06, 0, 0.016, 0.016, 0.016, 6);
      mesh(tor, latheG([[0.075*W, 0.32], [0.085*W, 0.35], [0.06*W, 0.38]], 12, 0.9, 1), cloth);                      // col
      if(o.cross !== false) mesh(tor, tubeG([[0.06*W, 0.33, -0.1*W], [0.095*W, 0.18, 0], [0.07*W, 0.05, 0.1*W]], 0.012, 0.012, 10, 5), toon(o.strap || "#e5e2da")); }
    if(out === "armor" && arm){ mesh(tor, latheG([[0.104*W, 0.15], [0.118*W, 0.2], [0.132*W, 0.26], [0.13*W, 0.31], [0.092*W, 0.345]], 16, 0.8, 1.02, Math.PI*0.42, Math.PI*1.16), arm);
      mesh(tor, tubeG([[0.06*W, 0.27, -0.09*W], [0.1*W, 0.25, 0], [0.06*W, 0.27, 0.09*W]], 0.008, 0.008, 10, 5), gold);
      mesh(tor, latheG([[0.117*W, 0.05], [0.14*W, -0.05], [0.16*W, -0.17]], 14, 0.8, 1.04), o.skirt ? toon(o.skirt) : teamD); }
    if(out === "suit"){ mesh(tor, latheG([[0.106*W, 0.12], [0.12*W, 0.2], [0.133*W, 0.27], [0.13*W, 0.31], [0.09*W, 0.345]], 16, 0.8, 1.02), arm || cloth);
      if(glow) for(const z of [-0.05, 0.05]) box(tor, glow, 0.1*W, 0.22, z*W, 0.006, 0.12, 0.008); }
    if(o.vest) mesh(tor, latheG([[0.108*W, 0.08], [0.12*W, 0.2], [0.13*W, 0.3], [0.09*W, 0.34]], 14, 0.84, 1.03), toon(o.vest));
    if(arm && out !== "tribal"){ for(const z of [-1, 1]) for(let i = 0; i < (out === "armor" || out === "suit" ? 3 : 1); i++) mesh(tor, latheG([[0.075*W - i*0.01, -0.02], [0.08*W - i*0.01, 0.0], [0.06*W - i*0.012, 0.03], [0.001, 0.045 - i*0.006]], 12), i ? armD : arm, -0.005, 0.32 - i*0.028, z*(0.145*W + i*0.005), z*0.35, 0, 0); }
    if(fur && (out === "fur" || o.mane)) for(let i = 0; i < 7; i++){ const z = (-0.09 + i*0.03)*W; mesh(tor, tubeG([[0.02, 0.35, z], [-0.04*W, 0.33, z*1.1], [-0.1*W, 0.25, z*1.15]], 0.035*W, 0.005, 8, 5), fur); }   // crinière
    if(o.pack) mesh(tor, latheG([[0.05, -0.1], [0.07, -0.05], [0.07, 0.07], [0.05, 0.1]], 10, 0.8, 1.2), toon(o.pack), -0.15*W, 0.2, 0);
    if(o.tank) for(const z of [-0.04, 0.04]) cyl(tor, toon(o.tank), -0.15*W, 0.2, z, 0.035, 0.22, 1, 0, 0, 10);
    if(o.cape){ const cp = pivot(tor, "cape", -0.06*W, 0.33, 0);
      mesh(cp, latheG([[0.1*W, 0.0], [0.15*W, -0.15], [0.2*W, -0.38], [0.23*W, -0.6]], 16, 0.55, 1.1, Math.PI*0.62, Math.PI*0.76), o.capeCol ? toon(o.capeCol) : team);
      mesh(cp, latheG([[0.098*W, 0.0], [0.148*W, -0.15], [0.198*W, -0.38], [0.228*W, -0.6]], 16, 0.53, 1.08, Math.PI*0.62, Math.PI*0.76), o.capeIn ? toon(o.capeIn) : teamD);
      mesh(cp, tubeG([[0, 0.01, -0.11*W], [0.03, 0.02, 0], [0, 0.01, 0.11*W]], 0.012, 0.012, 10, 6), gold); }
    if(o.wings){ const wm = toon(o.wings, {rim: 0.6}), bone = toon(shade(o.wings, 0.6)); for(const sd of [-1, 1]){ const wg = pivot(tor, sd < 0 ? "wingR" : "wingL", -0.09*W, 0.3, sd*0.08*W);
      mesh(wg, tubeG([[0, 0, 0], [-0.12, 0.16, sd*0.05], [-0.3, 0.26, sd*0.08]], 0.016, 0.006, 10, 5), bone);
      const mw = mesh(wg, batWingG(), wm, 0, 0, sd*0.05); mw.scale.set(0.85, 0.85, 1); } }
    if(o.tail){ const tl = pivot(body, "tail", -0.1*W, 0.02, 0); mesh(tl, tubeG([[0, 0, 0], [-0.12, -0.04, 0], [-0.24, -0.02, 0], [-0.32, 0.05, 0]], 0.04*W, 0.01, 12, 6), toon(o.tail, {rim: 0.6})); }
    // cou et tête
    cyl(tor, out === "fur" || out === "stone" ? (fur || skin) : skin, 0.005, 0.38, 0, 0.034*W, 0.07, 1, 0, 0, 10);
    const hd = pivot(tor, "head", 0.012, 0.41, 0), H = o.head || "human";
    if(H === "human"){
      const face = toon("#ffffff", {map: faceTex(skinC, o.iris || "#4f7cff", o.brow || shade(o.hair || "#3b2416", 0.8), !!o.fem), rim: 0.35});
      mesh(hd, headG(), face, 0, 0.085, 0).scale.set(0.155, 0.175, 0.15);
      ball(hd, skin, 0.002, 0.08, -0.075, 0.02, 0.035, 0.012, 8); ball(hd, skin, 0.002, 0.08, 0.075, 0.02, 0.035, 0.012, 8);
      hairdo(hd, o);
      if(o.horns){ const hm = toon(o.horns); for(const z of [-0.05, 0.05]) mesh(hd, tubeG([[0, 0.15, z], [-0.03, 0.22, z*1.3], [-0.08, 0.25, z*1.4]], 0.018, 0.002, 8, 5), hm); }
    } else if(H === "wolf"){ const f = toon(o.fur || "#5b5566", {rim: 0.6}), fl = toon(lerpC(o.fur || "#5b5566", "#e7e1d6", 0.5));
      mesh(hd, latheG([[0.001, 0.0], [0.07, 0.02], [0.085, 0.07], [0.07, 0.12], [0.001, 0.14]], 14, 1.05, 0.9), f, -0.01, 0.0, 0);                      // crâne
      const sn = mesh(hd, latheG([[0.045, 0], [0.04, 0.05], [0.028, 0.1], [0.012, 0.13], [0.001, 0.135]], 12, 0.85, 0.9), fl, 0.04, 0.05, 0, 0, 0, -Math.PI/2 + 0.12);  // museau
      ball(hd, toon("#1a1418"), 0.175, 0.045, 0, 0.03, 0.025, 0.03, 8);
      for(const z of [-0.045, 0.045]){ mesh(hd, latheG([[0.025, 0], [0.018, 0.05], [0.001, 0.09]], 6, 0.5, 1), f, -0.02, 0.11, z, z*1.5, 0, 0.25); box(hd, glowMat(o.eyes || "#fde047"), 0.068, 0.085, z*0.8, 0.015, 0.012, 0.022); }
      for(let i = 0; i < 6; i++){ const z = -0.06 + i*0.024; mesh(hd, tubeG([[-0.03, 0.1, z], [-0.08, 0.06, z*1.2], [-0.1, -0.02, z*1.1]], 0.022, 0.004, 8, 5), f); }
      if(o.helm) helmet(hd, o.helm, 1, o);
    } else if(H === "fish"){ const f = toon(o.skin, {rim: 0.6}), fn = toon(o.fin || "#2dd4bf", {rim: 0.7});
      mesh(hd, latheG([[0.001, -0.02], [0.08, 0.0], [0.095, 0.06], [0.07, 0.13], [0.001, 0.16]], 14, 1.15, 0.95), f, 0.02, 0, 0);
      mesh(hd, tubeG([[0.1, 0.03, -0.05], [0.11, 0.0, 0], [0.1, 0.03, 0.05]], 0.012, 0.012, 8, 5), toon("#1a1418"));                                 // bouche
      for(const z of [-0.055, 0.055]){ ball(hd, glowMat(o.eyes || "#a7f3d0"), 0.085, 0.085, z, 0.035, 0.04, 0.025, 8); mesh(hd, tubeG([[0, 0.08, z], [-0.04, 0.12, z*1.6], [-0.08, 0.1, z*2.2]], 0.02, 0.003, 8, 5), fn); }
      for(let i = 0; i < 4; i++) mesh(hd, tubeG([[0.02 - i*0.03, 0.15, 0], [-0.02 - i*0.03, 0.24 - i*0.02, 0], [-0.07 - i*0.03, 0.22 - i*0.03, 0]], 0.012, 0.002, 8, 4), fn);
    } else if(H === "robot"){ const mt = toon(o.armor || "#9ca3af", {spec: 0.9, rim: 0.7});
      mesh(hd, latheG([[0.001, 0.0], [0.07, 0.01], [0.085, 0.07], [0.075, 0.13], [0.04, 0.16], [0.001, 0.165]], 14, 1.05, 0.95), mt, 0, 0, 0);
      box(hd, glowMat(o.eyes || "#22d3ee"), 0.082, 0.085, 0, 0.012, 0.022, 0.11); for(const z of [-0.075, 0.075]) cyl(hd, toon("#3f3f46", {spec: 0.6}), 0, 0.08, z, 0.022, 0.02, 1, 0, Math.PI/2, 10);
      mesh(hd, tubeG([[-0.02, 0.15, 0.03], [-0.04, 0.22, 0.04], [-0.07, 0.25, 0.05]], 0.006, 0.003, 6, 4), mt); ball(hd, glowMat(o.eyes || "#22d3ee"), -0.07, 0.25, 0.05, 0.015);
    } else if(H === "skull"){ const st = toon(o.skin || "#9b948a", {rim: 0.6});
      mesh(hd, latheG([[0.001, 0.0], [0.065, 0.01], [0.08, 0.07], [0.07, 0.13], [0.001, 0.15]], 12, 1.1, 0.9), st, 0, 0, 0);
      mesh(hd, latheG([[0.04, 0], [0.03, 0.05], [0.001, 0.07]], 8, 0.8, 0.9), st, 0.06, 0.04, 0, 0, 0, -Math.PI/2);
      for(const z of [-0.035, 0.035]) box(hd, glowMat(o.eyes || "#ef4444"), 0.072, 0.085, z, 0.012, 0.014, 0.025);
      const hm = toon(o.horns || "#3f3f46"); for(const z of [-0.05, 0.05]) mesh(hd, tubeG([[0, 0.12, z], [-0.04, 0.2, z*1.4], [-0.1, 0.22, z*1.6], [-0.13, 0.17, z*1.6]], 0.022, 0.003, 10, 5), hm);
    }
    if(H === "human") helmet(hd, o.helm, 1, o);
    // bras
    for(const [nm, z] of [["armB", -0.15*W], ["armF", 0.15*W]]){
      const A = pivot(tor, nm, 0, 0.31, z), sleeve = out === "tribal" || out === "rags" ? skin : out === "fur" || out === "stone" ? (fur || cloth) : out === "suit" && arm ? arm : cloth;
      mesh(A, latheG([[0.03*W, -0.2], [0.036*W, -0.12], [0.04*W, -0.04], [0.035*W, 0.0]], 12), sleeve);
      const fa = pivot(A, nm + "2", 0, -0.2, 0);
      ball(fa, arm && out !== "coat" ? arm : sleeve, 0, 0, 0, 0.05*W, 0.05, 0.05*W, 8);
      mesh(fa, latheG([[0.03*W, -0.14], [0.04*W, -0.11], [0.038*W, -0.04], [0.032*W, 0.0]], 12), arm && (out === "armor" || out === "suit") ? arm : sleeve);
      const handM = o.claws ? (fur || skin) : arm && (out === "armor" || out === "suit") ? armD : (o.gloves ? toon(o.gloves) : skin);
      ball(fa, handM, 0.005, -0.165, 0, 0.05*W, 0.055, 0.045*W, 10);
      if(o.claws) for(const dz of [-0.018, 0, 0.018]) mesh(fa, tubeG([[0.01, -0.18, dz*W], [0.03, -0.22, dz*W], [0.05, -0.23, dz*W]], 0.01, 0.001, 6, 4), toon("#ece6da"));
      if(nm === "armF"){ const wpn = pivot(fa, "weapon", 0.005, -0.165, 0); weapon(wpn, o.weapon, o); }
      if(nm === "armB" && o.shield){ if(o.shield === "round"){ const sm = toon(o.shieldCol || o.team || "#3b82f6"); cyl(fa, sm, 0.02, -0.1, -0.06, 0.13, 0.025, 1, 0, Math.PI/2, 18); part(fa, gTor(), gold, 0.02, -0.1, -0.075, 0.25, 0.25, 0.1); ball(fa, gold, 0.02, -0.1, -0.08, 0.05, 0.05, 0.02); }
        else { const sp2 = mesh(fa, kiteShieldG(), toon(o.shieldCol || o.team || "#3b82f6"), 0.02, -0.11, -0.03, 0, Math.PI/2, 0); sp2.scale.setScalar(0.85); const r2 = mesh(fa, kiteShieldG(), arm || gold, 0.02, -0.11, -0.032, 0, Math.PI/2, 0); r2.scale.set(0.92, 0.92, 0.6); } }
      if(nm === "armB" && o.weapon2) weapon(pivot(fa, "weapon2", 0, -0.165, 0), o.weapon2, o);
    }
    root.userData.kind = "biped";
    return root;
  }
  // coiffures en mèches
  function hairdo(hd, o){
    const st = o.hairStyle || (o.hair ? "short" : "none"); if(st === "none" || !o.hair) return;
    const hm = toon(o.hair, {spec: 0.8, rim: 0.6});
    mesh(hd, new T.SphereGeometry(0.087, 18, 12, 0, Math.PI*2, 0, Math.PI*0.42), hm, -0.005, 0.098, 0);
    mesh(hd, new T.SphereGeometry(0.088, 18, 12, Math.PI*1.25, Math.PI*1.5, Math.PI*0.3, Math.PI*0.45), hm, -0.008, 0.092, 0);
    const n = st === "wild" ? 9 : 7;
    for(let i = 0; i < n; i++){ const z = -0.06 + i*0.12/(n - 1), L = (st === "wild" ? 0.07 : 0.05) + (i % 3)*0.01;
      mesh(hd, tubeG([[0.02, 0.17, z*0.8], [0.075, 0.15, z], [0.085, 0.13 - L*0.4, z*1.05], [0.08, 0.15 - L, z*1.1]], 0.016, 0.002, 8, 5), hm); }
    if(st === "wild") for(let i = 0; i < 6; i++){ const z = -0.06 + i*0.024; mesh(hd, tubeG([[0.0, 0.16, z], [-0.04, 0.22, z*1.3], [-0.09, 0.24 - (i % 2)*0.03, z*1.5]], 0.018, 0.002, 8, 5), hm); }
    if(st === "pony" || st === "long" || o.fem) for(const sd of [-1, 1]) mesh(hd, tubeG([[0.03, 0.15, sd*0.075], [0.06, 0.1, sd*0.088], [0.065, 0.02, sd*0.085], [0.05, -0.05, sd*0.07]], 0.018, 0.003, 10, 5), hm);
    const back = st === "long" ? 7 : 5, lb = st === "long" ? -0.22 : st === "short" || st === "wild" ? 0.03 : -0.06;
    for(let i = 0; i < back; i++){ const z = -0.05 + i*0.1/(back - 1); mesh(hd, tubeG([[-0.04, 0.15, z], [-0.085, 0.09, z*1.2], [-0.09, lb*0.5 + 0.03, z*1.1], [-0.07, lb, z]], 0.02, 0.004, 10, 5), hm); }
    if(st === "pony"){ const pony = pivot(hd, "pony", -0.07, 0.15, 0); ball(pony, toon(o.ribbon || "#b5303a"), 0, 0, 0, 0.035, 0.03, 0.05, 8);
      mesh(pony, tubeG([[0, 0, 0], [-0.06, -0.02, 0], [-0.1, -0.12, 0.01], [-0.09, -0.26, 0], [-0.07, -0.34, -0.01]], 0.034, 0.004, 14, 7), hm); }
  }
  function helmet(hd, h, s, o){
    if(!h) return; const met = toon(o.helmCol || "#b8bcc8"), team = toon(o.team || "#3b82f6");
    const cap = (mat, sy = 0.11, sc = 1) => ball(hd, mat, -0.005, 0.11*s, 0, 0.175*s*sc, sy*s, 0.17*s*sc, 12);
    if(h === "fur"){ cap(toon("#8a6a4a"), 0.1); }
    else if(h === "hoplite"){ const b = toon("#c9a14a"); cap(b, 0.15); box(hd, b, 0.05, 0.05, -0.06, 0.06, 0.1, 0.02); box(hd, b, 0.05, 0.05, 0.06, 0.06, 0.1, 0.02); for(let i = 0; i < 6; i++) ball(hd, team, -0.06 + i*0.025, 0.2*s + Math.sin(i/5*Math.PI)*0.03, 0, 0.04, 0.05, 0.025, 6); }
    else if(h === "knight"){ part(hd, gCyl(1, 12), met, 0.005, 0.09*s, 0, 0.18*s, 0.19*s, 0.175*s); ball(hd, met, 0.005, 0.18*s, 0, 0.18*s, 0.07, 0.175*s); box(hd, toon("#1b1820"), 0.09*s, 0.1*s, 0, 0.012, 0.018, 0.13*s); box(hd, toon("#1b1820"), 0.09*s, 0.06*s, 0, 0.012, 0.05, 0.015); cone(hd, team, -0.02, 0.24*s, 0, 0.02, 0.07); }
    else if(h === "morion"){ cap(met, 0.12); part(hd, gTor(), met, 0, 0.11*s, 0, 0.24*s, 0.24*s, 0.12*s, Math.PI/2); cone(hd, met, 0, 0.22*s, 0, 0.02, 0.06); }
    else if(h === "shako"){ cyl(hd, toon("#1f2937"), 0, 0.2*s, 0, 0.085*s, 0.14, 1.15, 0, 0, 12); ball(hd, team, 0.07*s, 0.27*s, 0, 0.035); box(hd, toon("#111"), 0.08*s, 0.14*s, 0, 0.05, 0.01, 0.14*s); }
    else if(h === "brodie"){ cap(toon("#6b7356"), 0.1); cyl(hd, toon("#6b7356"), 0, 0.12*s, 0, 0.15*s, 0.012, 1, 0, 0, 14); }
    else if(h === "m1"){ cap(toon("#556b2f"), 0.13, 1.06); }
    else if(h === "modern"){ cap(toon("#6b6248"), 0.13, 1.06); box(hd, toon("#111"), 0.06*s, 0.18*s, 0, 0.05, 0.03, 0.06); }
    else if(h === "future"){ ball(hd, toon(o.armor || "#e5e7eb"), 0.005, 0.08*s, 0, 0.19*s, 0.2*s, 0.18*s, 12); box(hd, glowMat(o.visor || "#22d3ee"), 0.08*s, 0.09*s, 0, 0.03, 0.04, 0.15*s); }
    else if(h === "hood"){ cone(hd, toon(o.hoodCol || o.cloth || "#3b0a18"), -0.01, 0.12*s, 0, 0.12*s, 0.26*s, 0.25); }
    else if(h === "antlers"){ const a = toon("#e7dfcf"); for(const z of [-0.05, 0.05]){ cyl(hd, a, -0.02, 0.24, z, 0.012, 0.18, 1, 0.3); cyl(hd, a, 0.03, 0.3, z, 0.01, 0.1, 1, -0.6); cyl(hd, a, -0.07, 0.29, z, 0.01, 0.1, 1, 0.9); } }
    else if(h === "crown"){ const g = toon("#facc15"); for(let i = 0; i < 5; i++) cone(hd, g, -0.05 + i*0.025, 0.2*s, 0, 0.015, 0.06); }
  }
  // ---- armes (tenues dans la main, pointées vers le bas du bras ; vers l'avant une fois le bras levé) ----
  function weapon(w, t, o){
    const wood = toon("#8b5a2b"), steel = toon("#d4d7de"), blk = toon("#26262e"), brass = toon("#c9a14a");
    switch(t){
      case "club": cyl(w, wood, 0, -0.12, 0, 0.03, 0.3, 1.6); break;
      case "sling": cyl(w, toon("#a07850"), 0, -0.08, 0, 0.008, 0.18); ball(w, toon("#888"), 0, -0.17, 0, 0.04); break;
      case "spear": cyl(w, wood, 0, -0.05, 0, 0.012, 0.75); cone(w, brass, 0, -0.45, 0, 0.025, 0.08, Math.PI); break;
      case "pike": cyl(w, wood, 0, -0.1, 0, 0.012, 1.0); cone(w, steel, 0, -0.62, 0, 0.025, 0.09, Math.PI); break;
      case "sword": box(w, steel, 0, -0.22, 0, 0.025, 0.4, 0.05); box(w, brass, 0, -0.02, 0, 0.03, 0.03, 0.12); break;
      case "saber": box(w, steel, 0.02, -0.2, 0, 0.02, 0.36, 0.04, 0, 0, 0.12); break;
      case "blade": box(w, glowMat(o.glow || "#67e8f9"), 0, -0.24, 0, 0.02, 0.42, 0.05); box(w, blk, 0, -0.02, 0, 0.04, 0.05, 0.06); break;
      case "staff": cyl(w, wood, 0, -0.05, 0, 0.012, 0.8); ball(w, glowMat(o.glow || "#a78bfa"), 0, 0.36, 0, 0.07); break;
      case "bow": { const b = toon("#7c4a1e"); for(let i = -2; i <= 2; i++) box(w, b, 0.03 - Math.abs(i)*0.012, -0.1 + i*0.07, 0, 0.018, 0.075, 0.02, 0, 0, i*0.25); cyl(w, toon("#eee"), -0.01, -0.1, 0, 0.003, 0.34); break; }
      case "xbow": box(w, wood, 0, -0.08, 0, 0.04, 0.26, 0.04); box(w, steel, 0, -0.2, 0, 0.02, 0.03, 0.24); break;
      case "musket": case "rifle": case "sniper": { const L = t === "sniper" ? 0.6 : 0.5; box(w, t === "musket" ? wood : blk, 0, -L/2 + 0.05, 0, 0.035, L, 0.04); cyl(w, blk, 0.01, -L + 0.04, 0, 0.008, 0.15); if(t === "sniper") cyl(w, blk, 0.03, -0.2, 0, 0.015, 0.12, 1, 0, 0); if(o.bayonet) box(w, steel, 0, -L - 0.05, 0, 0.01, 0.12, 0.015); break; }
      case "smg": box(w, blk, 0, -0.12, 0, 0.05, 0.28, 0.045); box(w, blk, -0.03, -0.1, 0, 0.03, 0.06, 0.03); break;
      case "mg": box(w, blk, 0, -0.18, 0, 0.06, 0.42, 0.05); cyl(w, blk, 0.03, -0.12, 0.04, 0.04, 0.03, 1, 0, Math.PI/2); break;
      case "plasma": box(w, toon("#e5e7eb"), 0, -0.16, 0, 0.06, 0.36, 0.06); box(w, glowMat(o.glow || "#22d3ee"), 0.035, -0.16, 0, 0.012, 0.3, 0.07); break;
      case "flamer": box(w, blk, 0, -0.16, 0, 0.04, 0.34, 0.04); ball(w, glowMat("#fb923c"), 0, -0.34, 0, 0.04); break;
      case "torch": cyl(w, wood, 0, -0.1, 0, 0.015, 0.25); ball(w, glowMat("#fb923c"), 0, -0.25, 0, 0.06); break;
      case "orb": ball(w, glowMat(o.glow || "#ef4444"), 0, -0.05, 0, 0.09); break;
      case "lance": cyl(w, wood, 0, -0.25, 0, 0.018, 0.95, 0.4); break;
    }
  }
  // ---- quadrupède (cheval, loup, mammouth, raptor…) avec cavalier possible ----
  function quad(o){
    const root = new T.Group(), s = o.size || 1, c = toon(o.color || "#7c5a3a"), dk = toon(shade(o.color || "#7c5a3a", 0.7));
    const H = o.legLen || 0.45, body = pivot(root, "body", 0, H + 0.12*s, 0);
    const bl = (o.bodyLen || 0.7)*s, bh = (o.bodyH || 0.26)*s, bw = (o.bodyW || 0.26)*s;
    if(o.round) ball(body, c, 0, 0, 0, bl, bh*1.3, bw*1.3, 12);
    else { ball(body, c, -bl*0.08, 0, 0, bl*0.95, bh*1.15, bw*1.05, 12); ball(body, c, bl*0.28, bh*0.08, 0, bl*0.45, bh*1.3, bw*1.15, 10); }   // corps galbé : poitrail + ventre
    if(o.armorCol){ if(o.round){ mesh(body, latheG([[bw*0.72, -bh*0.15], [bw*0.7, bh*0.2], [bw*0.5, bh*0.55], [0.001, bh*0.62]], 16, bl*0.9/bw, 1), toon(o.armorCol, {rim: 0.6}), 0, 0, 0); part(body, gTor(), toon("#d8b25a", {spec: 1}), 0, -bh*0.13, 0, bl*1.25, bw*1.4, 0.08, Math.PI/2); } else ball(body, toon(o.armorCol), 0, bh*0.18, 0, bl*0.8, bh*0.95, bw*1.15, 10); }
    if(o.spikes){ for(let i = 0; i < 6; i++) cone(body, toon(o.spikes), -bl*0.35 + i*bl*0.14, bh*0.5, 0, 0.03*s, 0.12*s, -0.3); }
    if(o.mane) box(body, toon(o.mane), bl*0.3, bh*0.55, 0, bl*0.25, 0.06*s, bw*0.6);
    // cou + tête
    const nk = pivot(body, "head", bl*0.45, bh*0.3, 0);
    const snout = (len, r0, r1, col, y = 0) => mesh(nk, latheG([[r0*s, 0], [r0*0.95*s, len*0.4*s], [r1*s, len*s], [0.001, len*s + 0.01*s]], 12, 0.9, 0.85), col, 0.06*s, y, 0, 0, 0, -Math.PI/2 + 0.1);
    const ears = (col, h = 0.08) => { for(const z of [-0.04, 0.04]) mesh(nk, latheG([[0.022*s, 0], [0.015*s, h*0.6*s], [0.001, h*s]], 6, 0.5, 1), col, 0.02*s, 0.1*s, z*s, z*8, 0, 0.3); };
    const eyes2 = (col, x, y) => { for(const z of [-0.045, 0.045]) box(nk, glowMat(col), x*s, y*s, z*s, 0.015*s, 0.012*s, 0.02*s); };
    if(o.headType === "wolf" || o.headType === "hound"){ const fl = toon(lerpC(o.color || "#777", "#e7e1d6", 0.45));
      mesh(nk, latheG([[0.001, -0.02*s], [0.07*s, 0], [0.08*s, 0.06*s], [0.06*s, 0.11*s], [0.001, 0.12*s]], 12, 1.1, 0.95), c, 0.02*s, -0.02*s, 0, 0, 0, -Math.PI/2);
      snout(0.14, 0.045, 0.02, o.headType === "hound" ? c : fl, -0.01*s); ball(nk, toon("#1a1418"), 0.21*s, -0.01*s, 0, 0.03*s, 0.025*s, 0.03*s, 8);
      ears(c, o.headType === "hound" ? 0.05 : 0.09); eyes2(o.eyes || "#fde047", 0.11, 0.035);
      if(o.headType === "hound") for(let i = 0; i < 4; i++) cone(nk, toon("#f5f5f4"), 0.12*s + i*0.02*s, -0.045*s, 0.03*s, 0.006*s, 0.03*s, Math.PI);
      for(let i = 0; i < 5; i++){ const z = (-0.05 + i*0.025)*s; mesh(nk, tubeG([[-0.02*s, 0.06*s, z], [-0.08*s, 0.02*s, z*1.2], [-0.14*s, -0.05*s, z]], 0.025*s, 0.004*s, 8, 5), c); } }
    else if(o.headType === "horse"){ mesh(nk, tubeG([[0, -0.02*s, 0], [0.06*s, 0.12*s, 0], [0.1*s, 0.2*s, 0]], 0.06*s, 0.045*s, 8, 8), c);
      mesh(nk, latheG([[0.045*s, 0], [0.05*s, 0.08*s], [0.035*s, 0.2*s], [0.001, 0.21*s]], 12, 0.8, 0.85), c, 0.09*s, 0.22*s, 0, 0, 0, -Math.PI/2 - 0.55);
      ears(c, 0.06); for(const z of [-0.03, 0.03]) ball(nk, toon("#120c10"), 0.13*s, 0.22*s, z*s, 0.018*s, 0.02*s, 0.01*s);
      if(o.mane) for(let i = 0; i < 6; i++) mesh(nk, tubeG([[0.06*s - i*0.015*s, 0.24*s - i*0.04*s, 0], [0.0 - i*0.015*s, 0.22*s - i*0.04*s, 0], [-0.04*s - i*0.015*s, 0.15*s - i*0.04*s, 0]], 0.022*s, 0.004*s, 8, 5), toon(o.mane)); }
    else if(false){}
    else if(o.headType === "mammoth" || o.headType === "elephant"){ const mam = o.headType === "mammoth";
      mesh(nk, blobG(11, 0.05), c, 0.08*s, 0.02, 0).scale.set(0.32*s, 0.3*s, 0.28*s);
      const tr = pivot(nk, "trunk", 0.2*s, -0.02*s, 0); mesh(tr, tubeG([[0, 0, 0], [0.06*s, -0.12*s, 0], [0.05*s, -0.26*s, 0], [0.1*s, -0.34*s, 0]], 0.055*s, 0.025*s, 12, 8), c);
      for(const z of [-0.09, 0.09]) mesh(nk, tubeG([[0.16*s, -0.06*s, z*s], [0.3*s, -0.16*s, z*1.2*s], [0.38*s, -0.06*s, z*1.4*s], [0.36*s, 0.04*s, z*1.2*s]], 0.025*s, 0.006*s, 12, 6), toon("#f1ead8", {spec: 0.6}));
      for(const z of [-1, 1]){ const ear = mesh(nk, blobG(5, 0.04), dk, -0.02*s, 0.04*s, z*0.15*s); ear.scale.set(0.05*s, mam ? 0.16*s : 0.3*s, mam ? 0.12*s : 0.24*s); }
      for(const z of [-0.06, 0.06]) box(nk, toon("#1a1418"), 0.18*s, 0.06*s, z*s, 0.015*s, 0.02*s, 0.02*s);
      if(mam) for(let i = 0; i < 14; i++){ const x = -bl*0.4 + (i % 7)*bl*0.13, z = (i < 7 ? -1 : 1)*bw*0.55; mesh(body, tubeG([[x, 0, z], [x - 0.02*s, -bh*0.5, z*1.05], [x - 0.03*s, -bh*0.85, z*1.0]], 0.026*s, 0.004*s, 6, 5), toon(shade(o.color, 0.8))); } }
    else if(o.headType === "raptor"){ box(nk, c, 0.06, 0.1*s, 0, 0.08*s, 0.22*s, 0.08*s, 0, 0, -0.4); box(nk, c, 0.16*s, 0.2*s, 0, 0.2*s, 0.08*s, 0.08*s); box(nk, glowMat("#fde047"), 0.18*s, 0.23*s, 0, 0.02, 0.02, 0.09*s); }
    else if(o.headType === "bull"){ mesh(nk, latheG([[0.001, -0.02*s], [0.08*s, 0], [0.09*s, 0.08*s], [0.06*s, 0.14*s], [0.001, 0.15*s]], 12, 1.0, 0.95), c, 0.03*s, 0, 0, 0, 0, -Math.PI/2); snout(0.1, 0.06, 0.05, c, -0.02*s); for(const z of [-0.09, 0.09]) cone(nk, toon("#f1ead8"), 0.12*s, 0.1*s, z*s, 0.02*s, 0.12*s, 0, z > 0 ? 0.8 : -0.8); box(nk, glowMat(o.eyes || "#fb923c"), 0.18*s, 0.03*s, 0, 0.02, 0.02, 0.12*s); }
    else if(false){}
    else if(o.headType === "spider"){ ball(nk, c, 0.05, 0, 0, 0.16*s); for(let i = 0; i < 3; i++) box(nk, glowMat(o.eyes || "#f97316"), 0.12*s, 0.02 + i*0.015, (i - 1)*0.03, 0.02, 0.015, 0.015); }
    // queue
    if(o.tail !== false){ const tl = pivot(body, "tail", -bl*0.5, bh*0.2, 0); const tr = o.headType === "raptor";
      mesh(tl, tubeG([[0.02*s, 0, 0], [-0.1*s, tr ? 0 : -0.05*s, 0], [-0.22*s, tr ? -0.02*s : -0.14*s, 0], [-0.3*s, tr ? 0.0 : -0.2*s, 0]], (tr ? 0.06 : 0.04)*s, 0.008*s, 10, 6), toon(o.tailCol || o.color, {rim: 0.6})); }
    // pattes
    const lr = (o.legR || 0.038)*s;
    const legs = o.legs || 4;
    if(legs === 2){ for(const [nm, z] of [["legR", -bw*0.35], ["legL", bw*0.35]]){ const L = pivot(root, nm, -bl*0.05, H, z); box(L, c, 0, -H*0.45, 0, lr*2.2, H*0.9, lr*2); box(L, dk, 0.04*s, -H + 0.02, 0, lr*3.2, 0.04, lr*2.2); } }
    else for(const [nm, x, z] of [["legFR", bl*0.38, -bw*0.35], ["legFL", bl*0.38, bw*0.35], ["legBR", -bl*0.38, -bw*0.35], ["legBL", -bl*0.38, bw*0.35]]){
      const L = pivot(root, nm, x, H, z); const back = nm[3] === "B";
      part(L, gCyl(0.75, 8), c, back ? -0.02 : 0.01, -H*0.28, 0, lr*2.6, H*0.56, lr*2.6, 0, 0, back ? -0.25 : 0.1);
      part(L, gCyl(0.8, 8), c, back ? -0.01 : 0.025, -H*0.74, 0, lr*1.7, H*0.5, lr*1.7, 0, 0, back ? 0.2 : -0.05); ball(L, dk, 0.02, -H + 0.02, 0, lr*2.6, 0.05, lr*2.4, 7); }
    if(o.spiderLegs) for(let i = 0; i < 4; i++) for(const sd of [-1, 1]){ const L = pivot(root, "sleg" + i + (sd > 0 ? "L" : "R"), -bl*0.3 + i*bl*0.2, H, sd*bw*0.4);
      mesh(L, tubeG([[0, 0, 0], [(i - 1.5)*0.05*s, 0.12*s, sd*0.16*s], [(i - 1.5)*0.09*s, -0.05*s, sd*0.3*s], [(i - 1.5)*0.1*s, -H, sd*0.34*s]], 0.025*s, 0.008*s, 12, 6), toon(o.color || "#c9a14a", {spec: 0.8})); ball(L, toon("#3f3f46", {spec: 0.6}), (i - 1.5)*0.05*s, 0.12*s, sd*0.16*s, 0.04*s); }
    if(o.rider){ const r = humanoid(Object.assign({}, o.rider)); r.name = "rider"; r.scale.setScalar(o.riderScale || 0.75); r.position.set(-0.02, H + 0.12*s + bh*0.35 - 0.24*(o.riderScale || 0.75), 0); body.parent.add(r); }
    if(o.saddle) box(body, toon(o.saddle), 0, bh*0.52, 0, bl*0.28, 0.03, bw*1.02);
    root.userData.kind = "quad"; return root;
  }
  // ---- volants ----
  function flyer(o){
    const root = new T.Group(), body = pivot(root, "body", 0, 0.62, 0), c = toon(o.color || "#2a2030");
    if(o.type === "eye"){
      const fl = toon(o.color || "#3a2a4a", {rim: 0.7});
      mesh(body, blobG(3, 0.06), fl, -0.12, 0, 0).scale.set(0.34, 0.4, 0.4);                                          // chair derrière le globe
      eyeball(body, 0.06, 0.02, 0, 0.22, o.glow || "#a3e635", o.color || "#3a2a4a");
      for(let i = 0; i < 7; i++){ const tp = pivot(body, "tent" + i, -0.06 + (i % 3)*0.04, -0.16, (i - 3)*0.055); tp.rotation.x = (i - 3)*0.12; tentacleSegs(tp, fl, 5, 0.09, 0.035, o.glow); }
      if(o.armor){ for(let i = 0; i < 3; i++) mesh(body, latheG([[0.26, -0.02], [0.27, 0.02], [0.24, 0.05]], 16, 1, 1, Math.PI*(0.6 + i*0.1), Math.PI*0.8), toon(o.armor, {spec: 0.8}), -0.04, 0.08 + i*0.05, 0); }
    } else if(o.type === "drone"){
      const mt = toon(o.color || "#cbd5e1", {spec: 0.9, rim: 0.8}), jt = toon("#2a2a34", {spec: 0.7});
      mesh(body, latheG([[0.001, -0.07], [0.12, -0.05], [0.16, 0.0], [0.12, 0.06], [0.001, 0.08]], 16, 1.2, 1), mt); box(body, glowMat(o.glow || "#38bdf8"), 0.19, 0, 0, 0.012, 0.03, 0.12);
      for(const [x, z] of [[0.16, 0.2], [0.16, -0.2], [-0.16, 0.2], [-0.16, -0.2]]){ mesh(body, tubeG([[0, 0, 0], [x*0.7, 0.02, z*0.7], [x, 0.04, z]], 0.018, 0.014, 6, 6), jt);
        part(body, gTor(), mt, x, 0.06, z, 0.24, 0.24, 0.1, Math.PI/2); const rp = pivot(body, "rotor", x, 0.06, z); box(rp, toon("#111"), 0, 0, 0, 0.2, 0.006, 0.025); }
      const gun = pivot(body, "turret", 0.06, -0.09, 0); ball(gun, jt, 0, 0, 0, 0.06); cyl(gun, jt, 0.1, -0.01, 0, 0.014, 0.18, 1, -Math.PI/2);
    } else if(o.type === "swarm"){
      for(let i = 0; i < 14; i++){ const a = i*2.4, r = 0.12 + (i % 4)*0.06; box(body, i % 3 ? toon("#cbd5e1") : glowMat("#a78bfa"), Math.cos(a)*r, Math.sin(a*1.3)*r*0.8, Math.sin(a)*r, 0.06, 0.03, 0.06); }
    } else { // chauve-souris
      mesh(body, latheG([[0.001, -0.12], [0.07, -0.08], [0.09, 0.0], [0.07, 0.07], [0.001, 0.1]], 12, 1, 0.9), c, 0, 0, 0, 0, 0, -Math.PI/2 + 0.3);
      ball(body, c, 0.12, 0.05, 0, 0.13, 0.12, 0.12, 10); for(const z of [-0.04, 0.04]) mesh(body, latheG([[0.025, 0], [0.018, 0.05], [0.001, 0.1]], 6, 0.5, 1), c, 0.11, 0.1, z, z*6, 0, -0.2);
      for(let i = 0; i < 2; i++) cone(body, toon("#f5f5f4"), 0.17, 0.01, -0.015 + i*0.03, 0.007, 0.035, Math.PI);
      box(body, glowMat(o.eyes || "#ef4444"), 0.18, 0.05, 0, 0.015, 0.02, 0.07);
      if(o.armor) mesh(body, latheG([[0.075, -0.06], [0.095, 0.0], [0.08, 0.06]], 12, 1.05, 1.0), toon(o.armor, {spec: 0.8}), 0, 0.03, 0, 0, 0, -Math.PI/2 + 0.3);
      for(const sd of [-1, 1]){ const w = pivot(body, sd < 0 ? "wingR" : "wingL", -0.02, 0.05, sd*0.06); const wm = toon(o.wing || shade(o.color || "#2a2030", 1.25)), bone = toon(shade(o.color || "#2a2030", 0.7));
        mesh(w, batWingG(), wm, 0, 0, sd*0.02);
        mesh(w, tubeG([[0, 0, sd*0.03], [-0.08, 0.16, sd*0.03], [-0.2, 0.24, sd*0.03], [-0.36, 0.2, sd*0.03]], 0.014, 0.005, 10, 5), bone); }
      if(o.heads === 2) ball(body, c, 0.1, 0.1, 0.1, 0.11);
    }
    root.userData.kind = "fly"; return root;
  }
  // tentacule sculptée : segments effilés emboîtés, ventouses claires
  function tentacleSegs(p, mat, n, len, r, sucker){ let cur = p; const sk = toon(sucker || "#d8c8e8");
    for(let i = 0; i < n; i++){ const s = pivot(cur, "seg", 0, i ? -len : 0, 0), r0 = r*(1 - i/(n + 1)), r1 = r*(1 - (i + 1)/(n + 1));
      mesh(s, latheG([[r0, 0], [r0*1.05, -len*0.3], [r1*1.02, -len], [r1*0.9, -len*1.08]], 10), mat);
      if(i < n - 1) for(let j = 0; j < 2; j++) ball(s, sk, r0*0.75, -len*(0.3 + j*0.4), 0, r0*0.5, r0*0.5, r0*0.35, 6);
      if(i === n - 1) mesh(s, latheG([[r1, -len], [r1*0.5, -len*1.4], [0.001, -len*1.7]], 8), mat);
      cur = s; } }
  // volume organique bosselé (masses, rejetons)
  function peakG(seed){ return geo("peak" + seed, () => { const g = new T.ConeGeometry(0.5, 1, 9, 5), p = g.attributes.position;
    for(let i = 0; i < p.count; i++){ const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + 0.18*Math.sin(x*11 + seed)*Math.cos(z*9 + seed*1.7) + 0.1*Math.sin(y*14 + seed); p.setXYZ(i, x*k, y, z*k); }
    g.computeVertexNormals(); return g; }); }
  function blobG(seed, bumps = 0.12){ return geo("blob" + seed + bumps, () => { const g = new T.SphereGeometry(0.5, 28, 20), p = g.attributes.position, v = new T.Vector3();
    for(let i = 0; i < p.count; i++){ v.set(p.getX(i), p.getY(i), p.getZ(i)); const n = Math.sin(v.x*9 + seed)*Math.sin(v.y*8 + seed*2)*Math.sin(v.z*7 + seed*3) + 0.5*Math.sin(v.x*17 + v.y*13 + seed);
      v.multiplyScalar(1 + bumps*n); if(v.y < -0.3) v.y = -0.3 - (v.y + 0.3)*0.3; p.setXYZ(i, v.x, v.y, v.z); }
    g.computeVertexNormals(); g.userData.smoothN = true; return g; }); }
  // œil sculpté : globe veiné, iris en anneaux, pupille fendue, paupières
  function eyeball(p, x, y, z, r, iris, lid, yaw = 0){ const e = pivot(p, "eye", x, y, z); e.rotation.y = yaw;
    ball(e, toon("#f3ece0", {rim: 0.4}), 0, 0, 0, r*2, r*2, r*2, 14);
    cyl(e, toon(shade(iris, 0.6)), r*0.86, 0, 0, r*0.62, r*0.08, 1, -Math.PI/2, 0, 18); cyl(e, glowMat(iris), r*0.9, 0, 0, r*0.5, r*0.06, 1, -Math.PI/2, 0, 18);
    box(e, toon("#0c0810"), r*0.95, 0, 0, r*0.04, r*0.75, r*0.18); ball(e, toon("#ffffff"), r*0.92, r*0.25, r*0.2, r*0.16, r*0.16, r*0.1, 6);
    for(let i = 0; i < 4; i++) mesh(e, tubeG([[-r*0.5, Math.sin(i*1.6)*r*0.8, Math.cos(i*1.6)*r*0.8], [0, Math.sin(i*1.6 + 0.4)*r*0.95, Math.cos(i*1.6 + 0.4)*r*0.95], [r*0.5, Math.sin(i*1.6 + 0.2)*r*0.86, Math.cos(i*1.6 + 0.2)*r*0.86]], r*0.03, r*0.01, 6, 4), toon("#c0303a"));
    if(lid){ const lu = pivot(e, "lidU", 0, 0, 0), ld = pivot(e, "lidD", 0, 0, 0);
      mesh(lu, new T.SphereGeometry(r*1.08, 16, 8, 0, Math.PI*2, 0, Math.PI*0.3), toon(lid, {rim: 0.6}), 0, 0, 0, 0, 0, 0.25);
      mesh(ld, new T.SphereGeometry(r*1.08, 16, 8, 0, Math.PI*2, Math.PI*0.75, Math.PI*0.25), toon(lid, {rim: 0.6}), 0, 0, 0, 0, 0, -0.2); }
    return e; }
  // ---- masses (shoggoth, rejetons, kraken) ----
  function blob(o){
    const root = new T.Group(), body = pivot(root, "body", 0, 0.4, 0), c = toon(o.color || "#1e1b2e", {rim: 0.8}), cd = toon(shade(o.color || "#1e1b2e", 0.65)), gl = o.glow || "#a3e635";
    const big = !!o.kraken;
    if(big){ mesh(body, latheG([[0.001, -0.25], [0.3, -0.2], [0.4, 0.0], [0.36, 0.25], [0.24, 0.48], [0.1, 0.62], [0.001, 0.66]], 18, 1, 0.9), c, -0.05, 0, 0, 0, 0, 0.35);   // manteau de kraken
      for(let i = 0; i < 6; i++) ball(body, cd, -0.1 + Math.cos(i)*0.18, 0.25 + i*0.06, Math.sin(i)*0.2, 0.08, 0.06, 0.08, 8);
      mesh(body, latheG([[0.08, 0], [0.06, 0.08], [0.001, 0.14]], 10), toon("#2a1f1a", {spec: 0.8}), 0.32, -0.12, 0, 0, 0, -Math.PI/2 - 0.4); }                         // bec
    else { mesh(body, blobG(o.seed || 1, 0.16), c).scale.set(0.95, 0.8, 0.8); mesh(body, blobG((o.seed || 1) + 4, 0.2), c, 0.18, 0.22, 0.12).scale.set(0.45, 0.4, 0.4); mesh(body, blobG((o.seed || 1) + 7, 0.2), c, -0.2, 0.18, -0.1).scale.set(0.5, 0.42, 0.42);
      // gueule à crocs
      part(body, gTor(), toon("#1a0f14"), 0.34, -0.05, 0, 0.22, 0.14, 0.2, 0, Math.PI/2); for(let i = 0; i < 6; i++) cone(body, toon("#ece6da"), 0.38, -0.05 + (i % 2 ? 0.05 : -0.05), (i - 2.5)*0.03, 0.012, 0.05, i % 2 ? Math.PI : 0, 0, 4); }
    for(let i = 0; i < (o.eyes || 7); i++){ const a = -0.2 + (i % 4)*0.5, b = -0.25 + Math.floor(i/4)*0.45 + (i % 2)*0.1, r = 0.035 + (i % 3)*0.012;
      const dx = Math.cos(b)*Math.cos(a), dy = Math.sin(b), dz = Math.cos(b)*Math.sin(a);          // à la surface, côté caméra
      if(big) eyeball(body, 0.3 + dx*0.06, 0.05 + dy*0.25, dz*0.25, r, gl, o.color, -a);
      else eyeball(body, dx*0.47, 0.02 + dy*0.42, dz*0.42, r, gl, o.color, -a); }
    const nt = o.tents || 6; for(let i = 0; i < nt; i++){ const tp = pivot(body, "tent" + i, -0.15 + (i % 3)*0.15, big ? -0.18 : -0.1, (i < nt/2 ? -1 : 1)*0.2); tp.rotation.x = (i < nt/2 ? -1 : 1)*(big ? 0.5 : 0.9); tentacleSegs(tp, c, big ? 7 : 5, big ? 0.11 : 0.1, big ? 0.07 : 0.06, gl); }
    if(o.wings){ for(const sd of [-1, 1]){ const w = pivot(body, sd < 0 ? "wingR" : "wingL", -0.1, 0.35, sd*0.15); const wm = mesh(w, batWingG(), toon(o.wings, {rim: 0.6}), 0, 0, sd*0.05); wm.scale.set(1.4, 1.4, 1); } }
    if(o.crown) for(let i = 0; i < 7; i++) mesh(body, tubeG([[-0.12 + i*0.04, big ? 0.6 : 0.4, 0], [-0.14 + i*0.04, (big ? 0.6 : 0.4) + 0.12, 0], [-0.18 + i*0.04, (big ? 0.6 : 0.4) + 0.2, 0]], 0.02, 0.002, 6, 4), glowMat(o.crown));
    root.userData.kind = "blob"; return root;
  }
  // ---- véhicules et machines de guerre (coques sculptées par profil latéral) ----
  // profil latéral [[x, y], …] extrudé sur la largeur, arêtes biseautées
  function hullG(pts, width, bev = 0.012){ return geo("hull" + JSON.stringify(pts) + width + bev, () => { const sh = new T.Shape(); sh.moveTo(pts[0][0], pts[0][1]); for(const q of pts.slice(1)) sh.lineTo(q[0], q[1]); sh.closePath();
    const g = new T.ExtrudeGeometry(sh, {depth: Math.max(0.001, width - bev*2), bevelEnabled: bev > 0, bevelThickness: bev, bevelSize: bev, bevelSegments: 2, curveSegments: 6}); g.translate(0, 0, -(width - bev*2)/2); g.computeVertexNormals(); return g; }); }
  function rbox(p, mat, x, y, z, w, h, d, r = 0.02, rz = 0){ const hw = w/2 - r, hh = h/2 - r; const m = mesh(p, hullG([[-hw, -h/2], [hw, -h/2], [w/2, -hh], [w/2, hh], [hw, h/2], [-hw, h/2], [-w/2, hh], [-w/2, -hh]], d, Math.min(r, d*0.3)), mat, x, y, z, 0, 0, rz); return m; }
  function vehicle(o){
    const root = new T.Group(), body = pivot(root, "body", 0, 0, 0);
    const c = toon(o.color || "#5f6b48", {spec: 0.35, rim: 0.6}), dk = toon(shade(o.color || "#5f6b48", 0.62), {spec: 0.3}), blk = toon("#24242c", {spec: 0.4}), steel = toon("#9ca3af", {spec: 0.9});
    const team = toon(o.team || "#3b82f6"), wood = toon("#7c5a3a"), woodD = toon("#5b3f26"), brass = toon("#c9a14a", {spec: 1}), glass = toon("#9fd8f0", {spec: 1, rim: 0.8});
    const wheels = [];
    const wheel = (x, y, z, r, spokes) => { const wp = pivot(body, "wheel" + wheels.length, x, y, z);
      cyl(wp, blk, 0, 0, 0, r, 0.06, 1, 0, Math.PI/2, 16); cyl(wp, spokes ? wood : steel, 0, 0, z > 0 ? 0.012 : -0.012, r*0.62, 0.05, 1, 0, Math.PI/2, 12);
      ball(wp, steel, 0, 0, z > 0 ? 0.035 : -0.035, r*0.4, r*0.4, 0.02, 8); if(spokes) for(let i = 0; i < 6; i++) box(wp, woodD, 0, 0, z > 0 ? 0.03 : -0.03, r*1.55, 0.018, 0.02, 0, 0, i*Math.PI/6);
      else for(let i = 0; i < 5; i++) ball(wp, blk, Math.cos(i*1.26)*r*0.3, Math.sin(i*1.26)*r*0.3, z > 0 ? 0.045 : -0.045, 0.012, 0.012, 0.01, 5); wheels.push(wp); };
    // chenille : bande en stade + galets + barbotin
    const track = (x0, x1, y, r, z, w) => { const L = x1 - x0, sh = new T.Shape(); sh.absarc(x1 - r, y, r, -Math.PI/2, Math.PI/2, false); sh.absarc(x0 + r, y, r, Math.PI/2, Math.PI*1.5, false);
      const hole = new T.Path(); hole.absarc(x1 - r, y, r*0.72, -Math.PI/2, Math.PI/2, false); hole.absarc(x0 + r, y, r*0.72, Math.PI/2, Math.PI*1.5, false); sh.holes.push(hole);
      const g = new T.ExtrudeGeometry(sh, {depth: w, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1, curveSegments: 10}); g.translate(0, 0, -w/2); g.computeVertexNormals();
      mesh(body, g, blk, 0, 0, z); const n = Math.max(4, Math.round(L/(r*1.1)));
      for(let i = 0; i < n; i++) box(body, toon("#3a3a44"), x0 + r + i*(L - 2*r)/(n - 1), y - r*0.98, z, 0.03, 0.012, w*1.02);
      for(let i = 0; i < n - 1; i++) wheel(x0 + r + i*(L - 2*r)/(n - 2), y, z, r*0.62); };
    switch(o.type){
      case "ram": {
        mesh(body, hullG([[-0.45, 0.2], [0.45, 0.2], [0.45, 0.42], [0.15, 0.68], [-0.15, 0.68], [-0.45, 0.42]], 0.44, 0.01), wood);                    // abri à toit en pente
        for(let i = 0; i < 6; i++) box(body, woodD, -0.38 + i*0.15, 0.44, 0.225, 0.03, 0.46, 0.012);
        mesh(body, hullG([[-0.35, 0.42], [0.35, 0.42], [0.13, 0.62], [-0.13, 0.62]], 0.47, 0.008), toon("#6b4a2e")); for(let i = 0; i < 5; i++) box(body, toon("#8a8f98", {spec: 0.8}), -0.3 + i*0.15, 0.52, 0.24, 0.1, 0.02, 0.01, 0, 0, 0.6);
        cyl(body, toon("#5b3a1e"), 0.25, 0.3, 0, 0.06, 1.0, 0.95, Math.PI/2, 0, 12); const ramH = pivot(body, "turret", 0.75, 0.3, 0);
        mesh(ramH, latheG([[0.075, 0], [0.08, 0.05], [0.05, 0.12], [0.001, 0.14]], 10), steel, 0, 0, 0, 0, 0, -Math.PI/2); for(let i = 0; i < 3; i++) part(ramH, gTor(), steel, -0.1 - i*0.15, 0, 0, 0.15, 0.15, 0.12, 0, Math.PI/2);
        box(body, team, -0.05, 0.36, 0.232, 0.42, 0.1, 0.01); for(const x of [-0.3, 0.3]) for(const z of [-0.23, 0.23]) wheel(x, 0.12, z, 0.12, true); break; }
      case "wagon": {
        mesh(body, hullG([[-0.48, 0.22], [0.48, 0.22], [0.5, 0.44], [-0.5, 0.44]], 0.44, 0.012), wood); for(let i = 0; i < 4; i++) box(body, woodD, -0.36 + i*0.24, 0.33, 0.225, 0.02, 0.22, 0.012);
        mesh(body, hullG([[-0.42, 0.44], [0.42, 0.44], [0.36, 0.56], [-0.36, 0.56]], 0.42, 0.01), toon("#a16207")); for(let i = 0; i < 5; i++) cone(body, toon("#d4d4d8", {spec: 0.9}), -0.36 + i*0.18, 0.36, 0.25, 0.025, 0.16, -1.2, 0.4, 5);
        for(let i = 0; i < 3; i++){ const a = pivot(body, i ? "t" + i : "turret", -0.2 + i*0.2, 0.6, 0); cyl(a, brass, 0.1, 0, 0, 0.025, 0.24, 0.8, -Math.PI/2); } box(body, team, 0, 0.5, 0.215, 0.5, 0.06, 0.01);
        for(const x of [-0.3, 0.3]) for(const z of [-0.24, 0.24]) wheel(x, 0.15, z, 0.15, true); break; }
      case "cannon": {
        mesh(body, hullG([[-0.55, 0.08], [-0.5, 0.12], [0.05, 0.26], [0.12, 0.22], [0.05, 0.16], [-0.48, 0.04]], 0.1, 0.008), wood, 0, 0, 0.12); mesh(body, hullG([[-0.55, 0.08], [-0.5, 0.12], [0.05, 0.26], [0.12, 0.22], [0.05, 0.16], [-0.48, 0.04]], 0.1, 0.008), wood, 0, 0, -0.12);
        const tu = pivot(body, "turret", 0.02, 0.27, 0); tu.rotation.z = 0.1;
        mesh(tu, latheG([[0.085, -0.12], [0.09, -0.05], [0.07, 0.15], [0.06, 0.48], [0.075, 0.5], [0.06, 0.53], [0.04, 0.53]], 16), brass, 0, 0, 0, 0, 0, -Math.PI/2);
        ball(tu, brass, -0.14, 0, 0, 0.07); for(const x of [0.05, 0.3]) part(tu, gTor(), brass, x, 0, 0, 0.17, 0.17, 0.25, 0, Math.PI/2);
        wheel(0.0, 0.2, 0.2, 0.2, true); wheel(0.0, 0.2, -0.2, 0.2, true); break; }
      case "tank1": {
        mesh(body, hullG([[-0.55, 0.06], [-0.42, -0.02], [0.42, -0.02], [0.6, 0.12], [0.62, 0.36], [0.4, 0.5], [-0.45, 0.5], [-0.6, 0.34]], 0.16, 0.012), dk, 0, 0.12, 0.2);      // flancs losanges (la chenille fait le tour)
        mesh(body, hullG([[-0.55, 0.06], [-0.42, -0.02], [0.42, -0.02], [0.6, 0.12], [0.62, 0.36], [0.4, 0.5], [-0.45, 0.5], [-0.6, 0.34]], 0.16, 0.012), dk, 0, 0.12, -0.2);
        rbox(body, c, 0, 0.36, 0, 0.8, 0.34, 0.26, 0.03); const sp = pivot(body, "turret", 0.15, 0.38, 0.3);
        mesh(sp, hullG([[-0.1, -0.08], [0.08, -0.08], [0.12, 0.0], [0.08, 0.08], [-0.1, 0.08]], 0.14, 0.01), c); cyl(sp, blk, 0.22, 0, 0, 0.025, 0.24, 1, -Math.PI/2);
        for(let i = 0; i < 7; i++) ball(body, steel, -0.4 + i*0.13, 0.55, 0.285, 0.012, 0.012, 0.01, 5); box(body, team, -0.25, 0.42, 0.285, 0.22, 0.08, 0.01);
        for(let i = 0; i < 6; i++) wheel(-0.4 + i*0.16, 0.12, 0.29, 0.06); break; }
      case "tank": case "tankM": {
        const M = o.type === "tankM";
        mesh(body, hullG(M ? [[-0.48, 0.12], [-0.42, 0.06], [0.4, 0.06], [0.52, 0.16], [0.48, 0.26], [0.22, 0.3], [-0.48, 0.3]] : [[-0.46, 0.1], [-0.4, 0.05], [0.38, 0.05], [0.5, 0.15], [0.42, 0.3], [-0.46, 0.3]], 0.4, 0.015), c, 0, 0.06, 0);
        track(-0.48, 0.48, 0.13, 0.1, 0.24, 0.1); track(-0.48, 0.48, 0.13, 0.1, -0.24, 0.1);
        rbox(body, dk, 0, 0.27, 0.27, 0.95, 0.03, 0.06, 0.01); rbox(body, dk, 0, 0.27, -0.27, 0.95, 0.03, 0.06, 0.01);                                  // garde-boue
        const tu = pivot(body, "turret", M ? -0.08 : -0.04, 0.4, 0);
        mesh(tu, hullG(M ? [[-0.26, -0.05], [0.18, -0.05], [0.3, 0.0], [0.24, 0.07], [-0.24, 0.08]] : [[-0.2, -0.05], [0.16, -0.05], [0.22, 0.02], [0.14, 0.09], [-0.18, 0.09]], M ? 0.4 : 0.34, 0.015), c);
        mesh(tu, latheG([[0.026, 0], [0.024, 0.4], [0.034, 0.42], [0.034, 0.52], [0.025, 0.54]], 10), blk, M ? 0.28 : 0.2, 0.02, 0, 0, 0, -Math.PI/2);
        cyl(tu, dk, -0.06, 0.11, 0.08, 0.05, 0.03, 1, 0, 0, 12); cyl(tu, blk, -0.02, 0.12, -0.1, 0.012, 0.05); if(M){ for(let i = 0; i < 4; i++) rbox(tu, dk, -0.18 + i*0.11, 0.0, 0.205, 0.09, 0.09, 0.02, 0.01); mesh(tu, tubeG([[-0.2, 0.08, -0.12], [-0.22, 0.3, -0.13], [-0.25, 0.42, -0.14]], 0.004, 0.002, 6, 4), blk); }
        box(body, team, -0.25, 0.27, 0.205, 0.22, 0.06, 0.01); ball(body, glowMat("#fff4c2"), 0.47, 0.25, 0.14, 0.025); break; }
      case "jeep": {
        mesh(body, hullG([[-0.42, 0.16], [0.4, 0.16], [0.44, 0.26], [0.42, 0.34], [0.1, 0.36], [-0.42, 0.36]], 0.4, 0.015), c);
        mesh(body, hullG([[0.08, 0.36], [0.12, 0.36], [0.06, 0.5], [0.03, 0.5]], 0.38, 0.006), glass); box(body, blk, 0.43, 0.28, 0, 0.02, 0.06, 0.32);
        for(const z of [-0.15, 0.15]) ball(body, glowMat("#fff4c2"), 0.44, 0.31, z, 0.022);
        for(const x of [-0.26, 0.26]) for(const z of [-0.2, 0.2]){ mesh(body, latheG([[0.17, 0], [0.18, 0.02], [0.17, 0.05]], 12, 1, 1, 0, Math.PI), dk, x, 0.15, z, Math.PI/2, 0, 0); wheel(x, 0.13, z*1.12, 0.13); }
        const tu = pivot(body, "turret", -0.2, 0.46, 0); cyl(tu, blk, 0, -0.06, 0, 0.018, 0.12); rbox(tu, blk, 0.08, 0.01, 0, 0.22, 0.05, 0.05, 0.01); cyl(tu, blk, 0.25, 0.01, 0, 0.01, 0.16, 1, -Math.PI/2); box(tu, dk, 0.0, 0.04, 0, 0.02, 0.08, 0.14);
        box(body, team, -0.2, 0.27, 0.205, 0.3, 0.05, 0.01); break; }
      case "apc": {
        mesh(body, hullG([[-0.5, 0.16], [0.36, 0.16], [0.52, 0.28], [0.36, 0.46], [-0.5, 0.46]], 0.46, 0.015), c);
        for(let i = 0; i < 4; i++) for(const z of [-0.25, 0.25]) wheel(-0.36 + i*0.24, 0.13, z, 0.12);
        const tu = pivot(body, "turret", -0.05, 0.52, 0); mesh(tu, hullG([[-0.14, -0.05], [0.12, -0.05], [0.16, 0.02], [0.1, 0.06], [-0.12, 0.06]], 0.26, 0.012), dk); cyl(tu, blk, 0.3, 0.0, 0, 0.015, 0.32, 1, -Math.PI/2);
        for(let i = 0; i < 3; i++) rbox(body, dk, -0.3 + i*0.16, 0.36, 0.235, 0.12, 0.12, 0.01, 0.01); box(body, team, 0.05, 0.4, 0.235, 0.18, 0.05, 0.01); ball(body, glowMat("#fff4c2"), 0.47, 0.3, 0.15, 0.022); break; }
      case "hover": {
        const g = toon("#e5e7eb", {spec: 0.9, rim: 0.7});
        mesh(body, hullG([[-0.45, 0.26], [0.3, 0.24], [0.5, 0.3], [0.38, 0.36], [-0.1, 0.38], [-0.4, 0.36]], 0.26, 0.02), g);
        mesh(body, hullG([[0.18, 0.36], [0.36, 0.34], [0.26, 0.44]], 0.18, 0.008), glass); box(body, glowMat("#22d3ee"), 0, 0.22, 0, 0.75, 0.02, 0.18);
        for(const z of [-0.1, 0.1]) mesh(body, latheG([[0.035, 0], [0.04, 0.06], [0.03, 0.1]], 10), toon("#334155", {spec: 0.8}), -0.46, 0.31, z, 0, 0, Math.PI/2);
        ball(body, glowMat("#38bdf8"), -0.52, 0.31, 0, 0.04, 0.06, 0.18);
        const r = humanoid({skin: "#f6d3bd", cloth: "#cbd5e1", armor: "#f1f5f9", outfit: "suit", helm: "future", team: o.team, weapon: "plasma", glow: "#22d3ee", gloves: "#334155"}); r.name = "rider"; r.scale.setScalar(0.62); r.position.set(-0.08, 0.06, 0); body.add(r); break; }
      case "landship": {
        mesh(body, hullG([[-0.6, 0.2], [0.5, 0.2], [0.62, 0.34], [0.5, 0.62], [-0.55, 0.62], [-0.62, 0.4]], 0.5, 0.02), toon("#57534e", {spec: 0.4}));
        for(let i = 0; i < 7; i++) ball(body, steel, -0.5 + i*0.16, 0.58, 0.255, 0.014, 0.014, 0.01, 5);
        for(let i = 0; i < 3; i++) mesh(body, latheG([[0.06, 0], [0.055, 0.3], [0.07, 0.34], [0.07, 0.38]], 12), toon("#44403c"), -0.3 + i*0.28, 0.62, 0);
        for(let i = 0; i < 3; i++){ const tu = pivot(body, i ? "t" + i : "turret", -0.32 + i*0.32, 0.5, 0.25); ball(tu, dk, 0, 0, 0, 0.12, 0.1, 0.06); cyl(tu, blk, 0.12, 0, 0, 0.022, 0.22, 1, -Math.PI/2); }
        box(body, team, 0, 0.3, 0.255, 0.6, 0.06, 0.01); for(let i = 0; i < 4; i++) for(const z of [-0.27, 0.27]) wheel(-0.42 + i*0.28, 0.17, z, 0.17); ambientSmoke(body, [[-0.3, 1.0], [-0.02, 1.0], [0.26, 1.0]]); break; }
      case "behemoth": {
        mesh(body, hullG([[-0.5, 0.14], [0.45, 0.14], [0.55, 0.3], [0.45, 0.6], [-0.5, 0.6]], 0.5, 0.02), toon("#3f3f46", {spec: 0.5}));
        mesh(body, latheG([[0.2, 0], [0.22, 0.1], [0.18, 0.2], [0.001, 0.24]], 14, 1, 1, 0, Math.PI), toon("#57534e", {spec: 0.5}), -0.1, 0.6, 0, -Math.PI/2, 0, 0);
        for(let i = 0; i < 2; i++) mesh(body, latheG([[0.07, 0], [0.06, 0.32], [0.08, 0.36], [0.08, 0.4]], 12), toon("#292524"), -0.32 + i*0.2, 0.6, 0);
        for(let i = 0; i < 3; i++) box(body, glowMat("#fb923c"), 0.2 + i*0.1, 0.4, 0.255, 0.05, 0.06, 0.01);
        const tu = pivot(body, "turret", 0.3, 0.66, 0); ball(tu, toon("#78716c", {spec: 0.6}), 0, 0, 0, 0.12); cyl(tu, toon("#78716c"), 0.22, 0, 0, 0.04, 0.36, 0.9, -Math.PI/2);
        track(-0.5, 0.5, 0.13, 0.12, 0.27, 0.1); track(-0.5, 0.5, 0.13, 0.12, -0.27, 0.1); ambientSmoke(body, [[-0.32, 1.0], [-0.12, 1.0]]); break; }
      case "crab": crab(body, o, wheels); break;
    }
    root.userData.kind = o.type === "crab" ? "crab" : "veh"; root.userData.wheels = wheels.length; return root;
  }
  function ambientSmoke(body, pts){ body.userData.smoke = pts; }
  // robot-crabe mécanique (Machines) : dôme blindé, pattes articulées, yeux lumineux, canons
  function crab(body, o, wheels){
    const mc = toon(o.color || "#4b5a9a", {spec: 0.9, rim: 0.8}), md = toon(shade(o.color || "#4b5a9a", 0.6), {spec: 0.7}), joint = toon("#2a2a34", {spec: 0.8}), gl = glowMat(o.glow || "#d9f99d");
    const big = o.big ? 1.25 : 1, core = pivot(body, "core", 0, 0.42*big, 0);
    mesh(core, latheG([[0.001, -0.16], [0.2, -0.14], [0.27, -0.04], [0.26, 0.08], [0.18, 0.18], [0.001, 0.2]], 18, 1, 0.95), mc);
    for(let i = 0; i < 5; i++) mesh(core, latheG([[0.2 - i*0.02, 0.1 + i*0.02], [0.23 - i*0.02, 0.13 + i*0.02], [0.2 - i*0.02, 0.16 + i*0.02]], 16, 1, 0.96, Math.PI*(0.3 + i*0.02), Math.PI*(1.4 - i*0.04)), md);
    for(let i = 0; i < (o.big ? 4 : 2); i++){ const ex = 0.22, ey = 0.02 + (i % 2)*0.06, ez = (i < 2 ? -1 : 1)*0.06 + (i % 2 ? 0.03 : -0.03);
      rbox(core, joint, ex, ey, ez, 0.07, 0.05, 0.05, 0.012); box(core, gl, ex + 0.036, ey, ez, 0.006, 0.03, 0.035); }
    if(o.big){ const sp = pivot(core, "turret", 0, 0.22, 0); mesh(sp, latheG([[0.02, 0], [0.012, 0.25], [0.001, 0.32]], 8), md, 0, 0, 0, 0, 0, -0.3); for(let i = 0; i < 4; i++) ball(sp, glowMat("#fb923c"), 0.02 + i*0.02, 0.05 + i*0.04, 0, 0.012); }
    // canons-bras
    for(const sd of [-1, 1]){ const ar = pivot(core, sd < 0 ? "armB" : "armF", 0.18, -0.02, sd*0.2);
      mesh(ar, tubeG([[0, 0, 0], [0.12, 0.02, sd*0.05], [0.22, -0.03, sd*0.05]], 0.03, 0.025, 8, 6), joint); for(let i = 0; i < 3; i++) cyl(ar, mc, 0.26 + i*0.02, -0.03 + (i - 1)*0.025, sd*0.05, 0.016, 0.14, 1, -Math.PI/2); ball(ar, md, 0.2, -0.03, sd*0.05, 0.08, 0.08, 0.08); }
    // quatre pattes articulées
    for(let i = 0; i < 4; i++){ const front = i < 2, sd = i % 2 ? 1 : -1, L = pivot(body, "cleg" + i, front ? 0.12 : -0.12, 0.36*big, sd*0.18);
      ball(L, joint, 0, 0, 0, 0.07, 0.07, 0.07); mesh(L, tubeG([[0, 0, 0], [(front ? 0.12 : -0.12), 0.1, sd*0.12], [(front ? 0.2 : -0.2), 0.05, sd*0.2]], 0.04, 0.03, 8, 6), mc);
      ball(L, joint, front ? 0.2 : -0.2, 0.05, sd*0.2, 0.06, 0.06, 0.06); mesh(L, tubeG([[(front ? 0.2 : -0.2), 0.05, sd*0.2], [(front ? 0.24 : -0.24), -0.15, sd*0.24], [(front ? 0.22 : -0.22), -0.34*big, sd*0.25]], 0.035, 0.012, 8, 6), md);
      cone(L, joint, front ? 0.22 : -0.22, -0.34*big, sd*0.25, 0.03, 0.06, Math.PI); }
  }

  // ===================================================================
  //  Choix du modèle selon l'unité (race, époque, rang)
  // ===================================================================
  const HUMAN_GEAR = [
    {skin: "#e0a77f", cloth: "#7a5232", outfit: "tribal", w: ["club", "sling"], hair: "#3b2416", hairStyle: "wild", leather: "#6b4a2e"},
    {skin: "#f1c7a5", cloth: "#b91c1c", armor: "#c9a14a", outfit: "armor", skirt: "#b91c1c", helm: ["hoplite", null], w: ["spear", "bow"], shield: "round", hair: "#3b2416"},
    {skin: "#f6d3bd", cloth: "#3f4458", armor: "#d9dce6", outfit: "armor", helm: [null, null], w: ["sword", "xbow"], shield: "kite", cape: true, hair: "#c98b3f"},
    {skin: "#f6d3bd", cloth: "#5b2a86", armor: "#b8bcc8", outfit: "coat", helm: ["morion", null], w: ["pike", "musket"], hair: "#6b3f1d", vest: "#b8bcc8"},
    {skin: "#f6d3bd", cloth: "#1e3a8a", pants: "#e5e7eb", outfit: "coat", helm: ["shako", "shako"], w: ["musket", "musket"], bayonet: true, hair: "#4a2a12", boots: "#1c1917"},
    {skin: "#f1c7a5", cloth: "#5f6b7c", pants: "#4b5563", outfit: "coat", helm: ["brodie", "brodie"], w: ["rifle", "rifle"], bayonet: true, pack: "#5a5040", hair: "#3b2416", cross: false},
    {skin: "#f1c7a5", cloth: "#556b2f", pants: "#3f4f24", outfit: "uniform", helm: ["m1", "m1"], w: ["smg", "mg"], pack: "#4a5530", hair: "#2a1d14"},
    {skin: "#e8b48f", cloth: "#8a7d5c", pants: "#6b6248", outfit: "uniform", helm: ["modern", null], w: ["rifle", "sniper"], pack: "#5c5a40", vest: "#5c5a40", hair: "#1c1917", gloves: "#2a2420", cross: false},
    {skin: "#f6d3bd", cloth: "#cbd5e1", armor: "#f1f5f9", outfit: "suit", helm: ["future", null], w: ["blade", "plasma"], glow: "#22d3ee", hair: "#7dd3fc", gloves: "#334155"}];
  const IRIS = ["#7a5a3a", "#3f6fd8", "#4f7cff", "#5a8a3a", "#4a6fb0", "#6b8090", "#5a7a4a", "#3b4a6a", "#22d3ee"];
  const humanOpts = (e, k, team, extra) => { const G0 = HUMAN_GEAR[e], fem = (e + k) % 2 === 1;
    return Object.assign({skin: G0.skin, cloth: G0.cloth, pants: G0.pants, armor: G0.armor, outfit: G0.outfit, skirt: G0.skirt, helm: G0.helm ? G0.helm[Math.min(k, 1)] : null, weapon: G0.w[Math.min(k, 1)],
      shield: k === 0 ? G0.shield : null, cape: G0.cape && k === 0, pack: G0.pack, bayonet: G0.bayonet && k === 0, hair: G0.hair, hairStyle: fem ? (e % 3 === 0 ? "long" : "pony") : (G0.hairStyle || "short"), fem,
      iris: IRIS[e], team, glow: G0.glow, vest: G0.vest, boots: G0.boots, gloves: G0.gloves, leather: G0.leather, cross: G0.cross}, extra || {}); };
  const MACH = ["#8a8378", "#b08d57", "#a9adb6", "#c9a14a", "#9a8c7a", "#6b7280", "#475569", "#e2e8f0", "#f1f5f9"];
  const MGLOW = ["#fdba74", "#fb923c", "#f59e0b", "#facc15", "#fde047", "#a3e635", "#38bdf8", "#22d3ee", "#a78bfa"];
  function spec(d, team){
    const e = Math.min(d.era, 8), k = d.k, f = d.fac || "h", v = d.visual;
    if(f === "h"){
      const G0 = HUMAN_GEAR[e];
      if(e === 2 && k === 0) return animeKnight({team});
      if(k < 2) return humanoid(humanOpts(e, k, team));
      if(k === 2){
        if(e === 0) return quad({headType: "raptor", color: "#5f7a3a", legs: 2, legLen: 0.42, bodyLen: 0.55, bodyH: 0.24, bodyW: 0.22, rider: humanOpts(0, 0, team, {weapon: "spear"}), riderScale: 0.62, spikes: "#3f5a2a"});
        if(e <= 4) return quad({headType: "horse", color: ["#5b3a1e", "#7a4a26", "#e5e5e5", "#3a2a1e", "#2a1d14"][e], legLen: 0.42, mane: "#1f1610", saddle: "#7f1d1d", armorCol: e === 2 ? "#a9adb6" : null,
          rider: humanOpts(e, 0, team, {weapon: e === 2 ? "lance" : e === 4 ? "saber" : "sword", shield: null, cape: e === 2, helm: e === 2 ? "knight" : G0.helm ? G0.helm[0] : null}), riderScale: 0.62});
        if(e === 5) return humanoid(humanOpts(5, 0, team, {weapon: "flamer", pack: null, tank: "#57534e", bayonet: false}));
        if(e === 6) return vehicle({type: "jeep", color: "#56663a", team});
        if(e === 7) return vehicle({type: "apc", color: "#7a7458", team});
        return vehicle({type: "hover", team});
      }
      if(e === 0) return quad({headType: "mammoth", color: "#6b4a32", round: true, legLen: 0.32, bodyLen: 0.8, bodyH: 0.5, bodyW: 0.5, legR: 0.09, tailCol: "#4a3222"});
      if(e === 1) return quad({headType: "elephant", color: "#8a8a8f", round: true, legLen: 0.34, bodyLen: 0.8, bodyH: 0.46, bodyW: 0.48, legR: 0.08, armorCol: "#b91c1c", saddle: "#c9a14a"});
      if(e === 2) return vehicle({type: "ram", team}); if(e === 3) return vehicle({type: "wagon", team}); if(e === 4) return vehicle({type: "cannon", team});
      if(e === 5) return vehicle({type: "tank1", color: "#7a7660", team}); if(e === 6) return vehicle({type: "tank", color: "#56663a", team});
      if(e === 7) return vehicle({type: "tankM", color: "#9a8e70", team});
      return humanoid({armor: "#f1f5f9", cloth: "#cbd5e1", pants: "#64748b", outfit: "suit", head: "robot", eyes: "#22d3ee", weapon: "plasma", weapon2: "plasma", bulk: 1.5, team, glow: "#22d3ee", gloves: "#334155"});
    }
    if(f === "m"){
      const mc = MACH[e], gl = MGLOW[e], rb = (o) => humanoid(Object.assign({head: "robot", outfit: "suit", armor: mc, cloth: shade(mc, 0.55), pants: shade(mc, 0.5), skin: mc, eyes: gl, team, glow: gl, gloves: shade(mc, 0.6), boots: shade(mc, 0.5)}, o));
      if(k === 0) return rb({weapon: ["club", "spear", "sword", "pike", "rifle", "rifle", "smg", "blade", "blade"][e], shield: e === 1 || e === 2, bulk: e === 0 ? 1.25 : 1});
      if(k === 1) return rb({weapon: ["sling", "bow", "xbow", "musket", "rifle", "mg", "plasma", "plasma", "plasma"][e], pack: e >= 4 && e <= 5 ? "#57534e" : null});
      if(k === 2){
        if(e === 0) return quad({headType: "bull", color: "#8a8378", legLen: 0.34, bodyH: 0.34, bodyW: 0.34, legR: 0.08, eyes: gl});
        if(e === 1) return quad({headType: "bull", color: "#b08d57", legLen: 0.4, eyes: gl});
        if(e === 2 || e === 4) return quad({headType: "horse", color: mc, legLen: 0.42, armorCol: shade(mc, 0.8), rider: {head: "robot", outfit: "suit", armor: mc, cloth: shade(mc, 0.55), pants: shade(mc, 0.5), skin: mc, eyes: gl, glow: gl, weapon: e === 2 ? "lance" : "rifle", team}, riderScale: 0.62});
        if(e === 3) return quad({headType: "spider", color: "#c9a14a", legs: 0, spiderLegs: true, legLen: 0.36, bodyLen: 0.5, bodyH: 0.24, round: true, eyes: gl, tail: false});
        if(e === 5) return rb({bulk: 1.6, weapon: "mg", digitigrade: true});
        if(e === 6) return vehicle({type: "crab", color: "#4b5a9a", glow: gl, team});
        if(e === 7) return flyer({type: "drone", color: "#e2e8f0", glow: gl});
        return flyer({type: "swarm"});
      }
      if(e <= 2) return rb({bulk: 1.8, weapon: e === 2 ? "club" : "none", skin: mc});
      if(e === 3) return quad({headType: "bull", color: "#c9a14a", legLen: 0.36, bodyLen: 0.85, bodyH: 0.42, bodyW: 0.42, legR: 0.08, spikes: "#7c5a2a", eyes: gl});
      if(e === 4) return vehicle({type: "behemoth", team}); if(e === 5) return vehicle({type: "landship", team}); if(e === 6) return vehicle({type: "crab", color: "#3f4a86", glow: gl, big: true, team});
      return rb({bulk: 1.7, weapon: "plasma", weapon2: "plasma", eyes: gl});
    }
    if(f === "c"){
      const sk = CRE.skin[e], gl = CRE.glow[e];
      if(k === 0) return humanoid({head: "fish", skin: sk, fur: sk, outfit: "fur", armor: e >= 2 ? shade(sk, 0.55) : null, claws: true, fin: lerpC(sk, "#2dd4bf", 0.5), eyes: gl, team, tail: sk, hunch: 0.15, weapon: e >= 4 ? "spear" : "none", glow: gl});
      if(k === 1) return flyer({type: "eye", color: shade(sk, 0.7), iris: gl, glow: gl, armor: e >= 5 ? "#3f3a52" : null});
      if(k === 2 && e < 6) return quad({headType: "hound", color: shade(sk, 0.75), legLen: 0.38, spikes: shade(sk, 0.45), eyes: gl, bodyLen: 0.65});
      if(k === 2) return blob({color: shade(sk, 0.6), glow: gl, eyes: 9, seed: e + 2});
      return blob({kraken: true, color: shade(sk, 0.55), glow: gl, eyes: 3 + (e % 3), tents: 8, wings: e >= 6 ? "#2a2440" : null, crown: e >= 7 ? gl : null, seed: e});
    }
    if(f === "v"){
      const gl = FAC.v.glow[e];
      if(k === 0) return humanoid({skin: "#a7a3b0", cloth: "#3f3a46", pants: "#27272a", outfit: "rags", hunch: 0.35, claws: true, iris: "#ef4444", team, armor: e >= 6 ? "#4b5563" : null, hair: "#e5e7eb", hairStyle: "wild", brow: "#555"});
      if(k === 1) return humanoid({skin: "#f5ebeb", cloth: ["#3b0a18", "#7f1d1d", "#1f1b24", "#4c0519", "#1e1b4b", "#27272a", "#111827", "#3b0a18", "#0f172a"][e], pants: "#18181b", outfit: "coat", cross: false, cape: true, capeCol: "#1a1018", capeIn: "#9f1239",
        hair: e % 2 ? "#e5e7eb" : "#1f1f24", hairStyle: e % 2 ? "long" : "pony", fem: e % 2 === 1, iris: "#ef233c", weapon: "orb", glow: gl, team, helm: e === 7 ? "crown" : null, ribbon: "#9f1239", gloves: "#111", trim: "#c9a14a"});
      if(k === 2) return flyer({color: "#2a2030", eyes: gl, armor: e >= 4 ? "#4b5563" : null, heads: e === 6 ? 2 : 1, wing: e === 8 ? "#94a3b8" : null});
      { const stc = ["#8a847a", "#9ca3af", "#a8a29e", "#e7e5e4", "#3f3a46", "#6b7280", "#7f1d1d", "#b45309", "#a21caf"][e];
        return humanoid({head: "skull", skin: stc, fur: stc, outfit: "stone", wings: shade(stc, 0.75), horns: "#2a2430", bulk: 1.3, hunch: 0.25, claws: true, eyes: gl, team, tail: shade(stc, 0.8)}); }
    }
    // loups-garous
    const gl = FAC.w.glow[e], fur = ["#6b7280", "#8a7a66", "#5b4636", "#4b5563", "#7f1d1d", "#57534e", "#64748b", "#cbd5e1", "#1e3a8a"][e];
    if(k === 0) return quad({headType: "wolf", color: fur, legLen: 0.36, bodyLen: 0.62, bodyH: 0.24, bodyW: 0.22, eyes: gl, armorCol: e >= 3 ? (e >= 6 ? "#9ca3af" : "#57534e") : null, tailCol: fur});
    if(k === 1) return humanoid({head: "wolf", fur, outfit: "robe", cloth: ["#4a3426", "#5a4632", "#2f3a4a", "#3a4a2a", "#4a1a1a", "#4a4a3a", "#3a4a5a", "#2a2a4a", "#1e2a4a"][e], mane: true, weapon: e >= 5 ? "rifle" : "staff", glow: gl, eyes: gl, team, cape: e >= 3, tail: fur, trim: "#c9a14a"});
    if(k === 2) return humanoid({head: "wolf", fur, outfit: "fur", bulk: 1.35, hunch: 0.2, claws: true, eyes: gl, team, tail: fur, digitigrade: true, armor: e >= 6 ? "#9ca3af" : null, mane: true});
    { const wf = e >= 4 ? "#e7e5e4" : fur; return humanoid({head: "wolf", fur: wf, outfit: "fur", bulk: 1.7, hunch: 0.28, claws: true, eyes: gl, team, tail: wf, helm: e >= 4 ? "antlers" : null, digitigrade: true, mane: true}); }
  }

  // modèle prêt à l'emploi : fusion, mise à l'échelle sur la taille du jeu, ombres
  const TPL = new Map();
  function template(d, team){
    const key = (d.fac || "h") + d.era + "_" + d.k + "_" + team + (d.boss ? "B" : "");
    let t = TPL.get(key); if(t) return t;
    const model = spec(d, team);
    if(d.boss){ const bb0 = new T.Box3().setFromObject(model), h0 = bb0.max.y, rw = Math.max(0.4, (bb0.max.x - bb0.min.x)*0.75); part(model, gTor(), glowMat("#f43f5e"), 0, 0.02, 0, rw, rw, 0.12, Math.PI/2); for(let i = 0; i < 5; i++) cone(model, glowMat("#fbbf24"), -0.06 + i*0.03, h0 + 0.04, 0, 0.018, 0.08, (i - 2)*0.2); }
    mergeGroup(model);
    const bb = new T.Box3().setFromObject(model), sz = bb.getSize(new T.Vector3());
    const veh = model.userData.kind === "veh" || model.userData.kind === "crab";
    const s = Math.min(d.h / Math.max(0.01, sz.y), d.w*(veh ? 1.05 : 1.35) / Math.max(0.01, sz.x)) * (d.boss ? 1.05 : 1);
    const wrap = new T.Group(), inner = new T.Group(); inner.name = "inner"; wrap.add(inner); inner.add(model);
    model.scale.setScalar(s); model.position.y = -bb.min.y*s;
    model.traverse(o => { if(o.isMesh && !o.userData.ol){ o.castShadow = true; } });
    wrap.userData.kind = model.userData.kind;
    t = {obj: wrap, kind: model.userData.kind, s, pool: []}; TPL.set(key, t); return t;
  }
  function instance(d, team){ const t = template(d, team); const o = t.pool.pop() || t.obj.clone(); o.userData.tpl = t; o.userData.parts = null; return o; }
  function release(o){ if(o.parent) o.parent.remove(o); o.userData.tpl.pool.push(o); }
  function parts(o){ if(o.userData.parts) return o.userData.parts; const P = {}; o.traverse(n => { if(n.name) P[n.name] = P[n.name] || n; }); o.userData.parts = P; return P; }

  // ---------------- animation ----------------
  function animate(o, u, s, dir){
    const P = parts(o), kind = o.userData.kind, mv = u.moving !== false && !(u.atk > 0), ph = (u.walk || 0)*9, t = G.t + u.id*0.37;
    const p = u.atk > 0 ? 1 - u.atk/0.25 : 0, ranged = (u.def.range || 0) > 10;
    const sw = mv ? Math.sin(ph) : 0;
    if(kind === "biped"){
      if(P.legR){ P.legR.rotation.z = sw*0.55; P.legL.rotation.z = -sw*0.55; if(P.legR2){ P.legR2.rotation.z = -Math.max(0, -Math.cos(ph))*0.7*(mv ? 1 : 0); P.legL2.rotation.z = -Math.max(0, Math.cos(ph))*0.7*(mv ? 1 : 0); } }
      if(P.body) P.body.position.y = 0.5 + (mv ? Math.abs(Math.cos(ph))*0.025 : Math.sin(t*2.2)*0.006);
      if(P.armB) P.armB.rotation.z = -sw*0.45 + (P.weapon2 ? 1.4 : 0);
      if(P.armF){
        let a;
        if(p > 0 && !ranged){ a = p < 0.35 ? 0.2 + p/0.35*2.6 : p < 0.55 ? 2.8 - (p - 0.35)/0.2*2.4 : 0.4 + (p - 0.55)*0.4; }
        else if(ranged) a = 1.45 - (p > 0 && p < 0.3 ? p*0.6 : 0);
        else a = sw*0.45 + 0.15;
        P.armF.rotation.z = a; if(P.armF2) P.armF2.rotation.z = ranged ? 0 : -0.25;
      }
      if(P.torso) P.torso.rotation.z = -(P.torso.userData.h0 ?? (P.torso.userData.h0 = P.torso.rotation.z, P.torso.rotation.z)) + (p > 0 && !ranged ? -Math.sin(p*Math.PI)*0.25 : 0);
      if(P.torso) P.torso.rotation.z = (P.torso.userData.h0) + (p > 0 && !ranged ? -Math.sin(p*Math.PI)*0.25 : 0);
      if(P.cape) P.cape.rotation.z = -0.15 - (mv ? 0.25 + Math.sin(ph*2)*0.08 : Math.sin(t*1.6)*0.05);
      if(P.tail) P.tail.rotation.z = Math.sin(t*3)*0.25;
      if(P.pony) P.pony.rotation.z = (mv ? 0.25 + Math.sin(ph*2)*0.12 : Math.sin(t*1.8)*0.06) + (p > 0 ? 0.3 : 0);
      if(P.wingL){ const f = Math.sin(t*2.5)*0.15; P.wingL.rotation.x = f; P.wingR.rotation.x = -f; }
    } else if(kind === "quad"){
      const a = mv ? 0.55 : 0;
      for(const [n, k2] of [["legFR", 0], ["legBL", 0], ["legFL", Math.PI], ["legBR", Math.PI], ["legR", 0], ["legL", Math.PI]]) if(P[n]) P[n].rotation.z = Math.sin(ph + k2)*a;
      for(const n in P) if(n.startsWith("sleg")) P[n].rotation.x = Math.sin(ph + n.charCodeAt(4))*0.3*(mv ? 1 : 0.1);
      if(P.body) P.body.rotation.z = mv ? Math.sin(ph*2)*0.04 : 0;
      if(P.head) P.head.rotation.z = p > 0 ? -Math.sin(p*Math.PI)*0.6 : Math.sin(t*1.5)*0.05;
      if(P.tail) P.tail.rotation.y = Math.sin(t*4)*0.4;
      if(P.trunk) P.trunk.rotation.z = Math.sin(t*1.7)*0.3 + (p > 0 ? Math.sin(p*Math.PI)*0.8 : 0);
      if(P.rider){ const R = parts(P.rider); if(R.armF) R.armF.rotation.z = p > 0 ? (p < 0.4 ? p/0.4*2.6 : 2.6 - (p - 0.4)*3.5) : 0.6; if(R.legR){ R.legR.rotation.z = -0.9; R.legL.rotation.z = -0.9; } }
    } else if(kind === "fly"){
      if(P.body) P.body.position.y = 0.62 + Math.sin(t*3)*0.04;
      if(P.wingL){ const f = Math.sin(t*12)*0.55; P.wingL.rotation.z = f; P.wingR.rotation.z = f*0.9; P.wingL.rotation.x = 0.35; P.wingR.rotation.x = -0.35; }
      for(const n in P) if(n.startsWith("tent")){ let seg = P[n]; let i = 0; seg.traverse(x => { if(x.name === "seg"){ x.rotation.z = Math.sin(t*3 + i + n.charCodeAt(4))*0.35; i++; } }); }
      if(P.rotor) o.traverse(x => { if(x.name === "rotor") x.rotation.y = t*40; });
      if(P.body) P.body.rotation.z = p > 0 ? -Math.sin(p*Math.PI)*0.4 : 0;
    } else if(kind === "blob" || kind === "fly"){
      o.traverse(x => { if(x.name === "lidU" || x.name === "lidD"){ const b = (Math.sin(t*0.7 + (x.parent.position.x + x.parent.position.y)*20) > 0.97) ? 0.45 : 0; x.rotation.z = x.name === "lidU" ? -b : b; } });
    }
    if(kind === "blob"){
      if(P.body){ const k2 = 1 + Math.sin(t*2.4)*0.05; P.body.scale.set(k2, 2 - k2, 1); P.body.rotation.z = p > 0 ? -Math.sin(p*Math.PI)*0.3 : 0; }
      for(const n in P) if(n.startsWith("tent")){ let i = 0; P[n].traverse(x => { if(x.name === "seg"){ x.rotation.z = Math.sin(t*2 + i*0.8 + n.charCodeAt(4))*0.4; i++; } }); }
      if(P.wingL){ const f = Math.sin(t*3)*0.3; P.wingL.rotation.x = f; P.wingR.rotation.x = -f; }
    } else if(kind === "crab"){
      for(let i = 0; i < 4; i++){ const L = P["cleg" + i]; if(!L) continue; const ph2 = ph + (i === 0 || i === 3 ? 0 : Math.PI); L.rotation.z = mv ? Math.sin(ph2)*0.25 : 0; L.position.y = (L.userData.y0 ?? (L.userData.y0 = L.position.y)) + (mv ? Math.max(0, Math.sin(ph2))*0.03 : 0); }
      if(P.core){ P.core.position.y = (P.core.userData.y0 ?? (P.core.userData.y0 = P.core.position.y)) + (mv ? Math.abs(Math.sin(ph))*0.015 : Math.sin(t*2)*0.006); P.core.rotation.z = p > 0 && p < 0.3 ? -(0.3 - p)*0.25 : 0; }
      if(P.turret) P.turret.rotation.y = Math.sin(t*0.7)*0.2;
    } else if(kind === "veh"){
      const rot = (u.x - (u._x0 ?? (u._x0 = u.x)))*0.06*dir;
      o.traverse(x => { if(x.name && x.name.startsWith("wheel")) x.rotation.z = -rot; });
      if(P.body) P.body.position.y = mv ? Math.abs(Math.sin(ph*2))*0.006 : 0;
      if(P.turret) P.turret.position.x = (P.turret.userData.x0 ?? (P.turret.userData.x0 = P.turret.position.x)) - (p > 0 && p < 0.3 ? (0.3 - p)*0.25 : 0);
      if(P.rider){ const R = parts(P.rider); if(R.armF) R.armF.rotation.z = 1.4; if(R.legR){ R.legR.rotation.z = -1.1; R.legL.rotation.z = -1.1; } }
    }
  }

  // ===================================================================
  //  BASES, TOURELLES, DÉCOR
  // ===================================================================
  const STONE_T = new Map();
  function stoneTex(col, rows = 6, cols = 4){ const key = col + rows + cols; let t = STONE_T.get(key); if(t) return t;
    const c = document.createElement("canvas"); c.width = c.height = 256; const x = c.getContext("2d"); x.fillStyle = shade(col, 0.42); x.fillRect(0, 0, 256, 256);
    const rh = 256/rows, cw = 256/cols;
    for(let r = 0; r < rows; r++) for(let k = -1; k < cols + 1; k++){ const off = r % 2 ? cw/2 : 0, v = 0.86 + ((r*7 + k*13) % 5)*0.05;
      x.fillStyle = shade(col, v); x.fillRect(k*cw + off + 3, r*rh + 3, cw - 6, rh - 6); x.fillStyle = "rgba(255,255,255,.12)"; x.fillRect(k*cw + off + 3, r*rh + 3, cw - 6, 4); }
    t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(5, 4); STONE_T.set(key, t); return t; }
  function buildBase(s){
    const g = new T.Group(), e = s.era, f = s.fac, team = toon(s.team), tc = s.team;
    const stC = ["#9a8f80", "#e7e1d3", "#a8a29e", "#c2956b", "#d6d3d1", "#78716c", "#6b7280", "#64748b", "#e2e8f0"][e];
    const stone = e >= 5 ? toon(stC, {map: stoneTex(stC, 3, 2), rim: 0.5}) : toon("#ffffff", {map: stoneTex(stC), rim: 0.5});
    const roof = toon(["#6b4a2e", "#b91c1c", "#334155", "#7c2d12", "#1e3a8a", "#57534e", "#4b5563", "#334155", "#0f172a"][e]);
    if(f === "c"){
      const flesh = toon(e < 4 ? "#3b2a4a" : "#1c1a2e"), gl = glowMat(CRE.glow[e]);
      if(e < 4){ ball(g, flesh, 100, 70, -10, 200, 150, 140, 12); ball(g, flesh, 40, 40, 20, 90, 80, 80); ball(g, flesh, 160, 50, 10, 110, 90, 90);
        for(let i = 0; i < 6; i++) ball(g, gl, 60 + i*22, 60 + (i % 2)*40, 55, 10); }
      else { for(let i = 0; i < 4; i++) box(g, flesh, 60 + i*35, 60 + i*12, -10, 36, 120 + i*25, 90); box(g, gl, 110, 120, 40, 6, 60, 2); box(g, gl, 160, 90, 40, 6, 40, 2); }
      for(let i = 0; i < 3; i++){ const tp = pivot(g, "tent" + i, 30 + i*70, 20, 45); tentacleSegs(tp, toon("#4a2a55"), 6, 18, 9); tp.rotation.z = Math.PI + 0.3; }
    } else if(f === "v"){
      const st = toon(e < 4 ? "#3f3a46" : "#1f1b24"), rw = glowMat("#ff3b4b");
      box(g, st, 100, 70, -10, 170, 140, 110); for(const x of [30, 170]){ box(g, st, x, 110, -10, 40, 220, 40); cone(g, toon("#2a2030"), x, 250, -10, 30, 70, 0, 0, 4); }
      cone(g, toon("#2a2030"), 100, 175, -10, 75, 70, 0, 0, 4); for(let i = 0; i < 5; i++) box(g, rw, 50 + i*25, 90 + (i % 2)*30, 46, 8, 18, 2);
    } else if(f === "w"){
      const wd = toon(e < 4 ? "#6b4a2e" : "#4a3a2e");
      box(g, wd, 100, 55, -10, 180, 110, 110); cone(g, toon("#3f2a1e"), 100, 145, -10, 120, 80, 0, 0, 4);
      for(let i = 0; i < 9; i++) cyl(g, wd, 10 + i*22, 40, 60, 7, 80 + (i % 3)*15, 0.6);
      for(const x of [30, 170]){ cyl(g, toon("#a8a29e"), x, 110, 50, 5, 120); ball(g, toon("#e7e5e4"), x, 175, 50, 20); box(g, glowMat(FAC.w.glow[e]), x + 8, 178, 60, 6, 4, 2); }
    } else if(f === "m"){
      const mt = toon(MACH[e]), gl = glowMat(MGLOW[e]);
      box(g, mt, 100, 70, -10, 170, 140, 110); for(let i = 0; i < 3; i++) cyl(g, toon("#3f3f46"), 50 + i*45, 175, -30, 12, 90);
      const gr = pivot(g, "gear", 60, 120, 48); cyl(gr, toon("#c9a14a"), 0, 0, 0, 35, 8, 1, 0, Math.PI/2, 16); for(let i = 0; i < 12; i++) box(gr, toon("#c9a14a"), Math.cos(i*0.52)*38, Math.sin(i*0.52)*38, 0, 10, 10, 8, 0, 0, i*0.52);
      for(let i = 0; i < 4; i++) box(g, gl, 120 + i*18, 60, 46, 8, 30, 2);
    } else if(e === 0){
      ball(g, stone, 100, 60, -10, 220, 170, 150, 9); box(g, toon("#1c1917"), 150, 30, 60, 50, 60, 4);
      for(let i = 0; i < 9; i++) cone(g, toon("#7c5a3a"), 10 + i*24, 35, 70, 6, 70, 0, 0, 5);
    } else if(e === 1){
      box(g, stone, 100, 12, 0, 200, 24, 130); box(g, stone, 100, 30, 0, 185, 12, 120);
      for(let i = 0; i < 6; i++) cyl(g, stone, 30 + i*28, 95, 45, 9, 120, 0.9, 0, 0, 10);
      box(g, stone, 100, 162, 0, 190, 14, 125); cone(g, roof, 100, 195, 0, 105, 55, 0, 0, 4);
    } else if(e === 2){
      box(g, stone, 100, 90, -10, 160, 180, 120); for(let i = 0; i < 7; i++) box(g, stone, 30 + i*23, 188, 47, 14, 16, 10);
      box(g, toon("#5b3a1e"), 160, 30, 50, 40, 60, 4); for(const x of [20, 180]){ cyl(g, stone, x, 120, 20, 30, 240); cone(g, roof, x, 265, 20, 38, 50); }
      const fl = pivot(g, "flag", 20, 290, 20); cyl(fl, toon("#333"), 0, 0, 0, 2, 40); box(fl, team, 18, 12, 0, 36, 20, 1);
    } else if(e === 3 || e === 4){
      box(g, stone, 100, 75, -10, 190, 150, 130, 0, 0, 0); box(g, toon(shade(hex(stone.color), 0.8)), 100, 156, -10, 200, 14, 140);
      for(let i = 0; i < 3; i++) box(g, toon("#1f1f26"), 175, 60 + i*35, 56, 20, 10, 4); cyl(g, stone, 40, 200, -10, 25, 110); cone(g, roof, 40, 275, -10, 32, 45);
      const fl = pivot(g, "flag", 120, 200, 20); cyl(fl, toon("#333"), 0, 0, 0, 2, 60); box(fl, team, 18, 20, 0, 36, 22, 1);
    } else if(e <= 7){
      box(g, stone, 100, 80, -10, 180, 160, 130); box(g, toon(shade(hex(stone.color), 0.75)), 100, 165, -10, 190, 14, 140);
      for(let i = 0; i < 3; i++) box(g, toon("#111827"), 170, 50 + i*35, 56, 26, 8, 4);
      box(g, team, 100, 30, 56, 180, 8, 2);
      if(e >= 6){ cyl(g, toon("#334155"), 50, 200, -10, 3, 70); }
      if(e === 7){ const rd = pivot(g, "radar", 50, 240, -10); ball(rd, toon("#cbd5e1"), 0, 0, 0, 36, 10, 36); }
      if(e >= 5) for(let i = 0; i < 5; i++) ball(g, toon("#c2a878"), 150 + i*14, 8, 70, 14, 9, 10);
    } else {
      cyl(g, stone, 100, 100, -10, 70, 200, 0.7, 0, 0, 8); for(let i = 0; i < 3; i++) cyl(g, glowMat("#22d3ee"), 100, 60 + i*55, -10, 74 - i*8, 4, 1, 0, 0, 16);
      cone(g, toon("#0f172a"), 100, 230, -10, 40, 70, 0, 0, 8); ball(g, glowMat("#a5f3fc"), 100, 275, -10, 14);
    }
    // tour des tourelles (alignée sur turretPos : x = 122, étages de 36)
    for(let i = 0; i < s.slots; i++){ const y = 140 + i*36; if(i > 0) box(g, toon("#3f3a46"), 122, y - 16, 0, 22, 34, 22); box(g, toon("#2a2430"), 122, y - 4, 0, 46, 8, 34); }
    mergeGroup(g); g.traverse(o => { if(o.isMesh && !o.userData.ol){ o.castShadow = true; o.receiveShadow = true; } });
    return g;
  }
  const TURTPL = new Map();
  function turretModel(def, team){
    const key = (def.fac || "h") + def.era + "_" + def.k + team; let t = TURTPL.get(key); if(t) return t.clone();
    const g = new T.Group(), e = def.era, k = def.k, f = def.fac || "h";
    const metal = toon(e < 3 ? "#8b5a2b" : e < 5 ? "#a8823c" : e < 7 ? "#4b5563" : "#cbd5e1"), blk = toon("#1f1f26");
    box(g, toon("#3f3a46"), 0, 4, 0, 30, 8, 26);
    const head = pivot(g, "aim", 0, 14, 0);
    if(f === "c"){ const c = toon(CRE.skin[e]), gl = glowMat(CRE.glow[e]);
      if(k === 1){ cyl(g, c, 0, 12, 0, 3, 16); ball(head, toon("#f5f0e6"), 0, 6, 0, 18); ball(head, gl, 8, 6, 0, 6); }
      else { ball(head, c, 0, 6, 0, 22, 18, 18); ball(head, gl, 8, 8, 0, 7); if(k === 3) { const tp = pivot(head, "tent", 0, 10, 0); tentacleSegs(tp, c, 5, 7, 4); tp.rotation.z = Math.PI; } } }
    else if(f === "v"){ const st = toon("#2a2030"), gl = glowMat(FAC.v.glow[e]);
      if(k === 0){ cyl(g, st, 0, 12, 0, 8, 14, 1.4); ball(head, glowMat("#ff4d4d"), 0, 4, 0, 14); }
      else if(k === 2){ cyl(g, st, 0, 12, 0, 4, 16); ball(head, gl, 0, 8, 0, 16); }
      else { box(head, toon("#57534e"), 4, 4, 0, 22, 16, 16); cyl(head, blk, 18, 4, 0, 3, 14, 1, -Math.PI/2); } }
    else if(f === "w"){ const wd = toon("#6b4a2e");
      if(k === 0){ cyl(g, wd, 0, 22, 0, 6, 36); box(head, toon("#e7e5e4"), 0, 18, 0, 12, 10, 10); }
      else if(k === 3){ cyl(g, wd, 0, 22, 0, 6, 36); ball(head, toon("#3f5a2a"), 0, 22, 0, 30); }
      else { box(head, wd, 6, 2, 0, 28, 5, 6); cone(head, toon("#d6d3d1"), 22, 2, 0, 3, 8, -Math.PI/2); } }
    else if(f === "m"){ const mt = toon(MACH[e]), gl = glowMat(MGLOW[e]);
      if(k === 2){ cyl(g, mt, 0, 18, 0, 6, 26); for(let i = 0; i < 4; i++) cyl(g, toon("#c9a14a"), 0, 10 + i*6, 0, 9, 2, 1, 0, 0, 12); ball(head, gl, 0, 20, 0, 12); }
      else if(k === 3){ cone(head, mt, 12, 2, 0, 7, 24, -Math.PI/2, 0, 6); box(head, mt, -4, 2, 0, 14, 12, 14); }
      else { box(head, mt, 0, 2, 0, 16, 12, 16); cyl(head, blk, 14, 2, 0, 3, 22, 1, -Math.PI/2); box(head, gl, 0, 9, 0, 6, 2, 6); } }
    else if(e < 3){
      if(k === 3){ cyl(g, toon("#3f3f46"), 0, 14, 0, 11, 14, 1.3); ball(head, glowMat("#fb923c"), 0, 6, 0, 14); }
      else if(k === 2){ box(head, metal, 0, 0, 0, 26, 4, 12); const arm = pivot(head, "arm", -6, 2, 0); arm.rotation.z = 0.9; box(arm, metal, 0, 12, 0, 3, 24, 3); ball(arm, toon("#78716c"), 0, 26, 0, 7); }
      else { box(head, metal, 4, 0, 0, 24, 4, 6); box(head, metal, 12, 0, 0, 3, 16, 14); cyl(head, toon("#eee"), 4, 0, 0, 0.6, 22, 1, -Math.PI/2); }
    } else {
      const len = [22, 30, 24, 34][k], th = [3, 4, 6, 5][k];
      box(head, metal, 0, 2, 0, 16, 12, 16); cyl(head, blk, len/2 + 6, 2, 0, th/2 + 1, len, 0.9, -Math.PI/2, 0, 10);
      if(e >= 7 && k === 3) ball(head, glowMat("#22d3ee"), len + 7, 2, 0, 6);
      if(e >= 7 && k === 2) for(const z of [-4, 4]) cyl(head, toon("#e5e7eb"), 14, 2, z, 3, 16, 1, -Math.PI/2);
    }
    box(g, toon(team), 0, 1, 13.5, 26, 3, 1);
    mergeGroup(g); g.traverse(o => { if(o.isMesh && !o.userData.ol) o.castShadow = true; });
    TURTPL.set(key, g); return g.clone();
  }

  // ---- décor par époque : arbres, rochers, ruines… (bas poly) ----
  function prop(kind, sc, era){
    const g = new T.Group();
    const leafC = ["#4f6b2a", "#3f5a2a", "#2f5a3a", "#2e4f3a", "#4a5a30", "#57534e", "#4d5d33", "#5a6a40", "#5b3fa0"][era], leaf = toon(leafC, {rim: 0.7}), leaf2 = toon(shade(leafC, 1.25), {rim: 0.7}), trunk = toon("#5a3f2c", {rim: 0.5});
    const seed = Math.floor(sc*1000) % 97;
    const twist = (h, bend) => tubeG([[0, 0, 0], [bend*0.3, h*0.35, bend*0.2], [-bend*0.4, h*0.7, -bend*0.1], [bend*0.2, h, 0]], 5.5, 2.5, 12, 7);
    if(kind === "pine"){ mesh(g, twist(30, 3), trunk); for(let i = 0; i < 4; i++) mesh(g, latheG([[1, 0], [22 - i*4.5, 4], [17 - i*4, 9], [0.5, 26 - i*3]], 9), i % 2 ? leaf : leaf2, (i % 2 - 0.5)*2, 22 + i*13, 0, 0, i*0.7, 0); }
    else if(kind === "oak"){ mesh(g, twist(36, 8), trunk); mesh(g, tubeG([[2, 24, 0], [12, 34, 4], [20, 40, 2]], 3, 1.2, 8, 6), trunk); mesh(g, tubeG([[-1, 28, 0], [-12, 36, -3], [-18, 44, 0]], 3, 1.2, 8, 6), trunk);
      for(const [x, y, z, r] of [[0, 50, 0, 22], [16, 44, 6, 15], [-15, 46, -5, 16], [6, 60, -4, 14], [-6, 40, 9, 12]]) mesh(g, blobG(seed + x, 0.14), x > 0 ? leaf : leaf2, x, y, z).scale.setScalar(r*2); }
    else if(kind === "palm"){ mesh(g, tubeG([[0, 0, 0], [4, 20, 0], [12, 40, 0], [20, 56, 0]], 4, 2.5, 12, 7), trunk); for(let i = 0; i < 7; i++){ const a = i*0.9; mesh(g, tubeG([[20, 56, 0], [20 + Math.cos(a)*16, 62, Math.sin(a)*16], [20 + Math.cos(a)*30, 50, Math.sin(a)*30]], 3, 0.5, 8, 4), leaf); } }
    else if(kind === "cypress"){ mesh(g, twist(14, 1), trunk); mesh(g, latheG([[0.5, 0], [9, 8], [11, 30], [7, 56], [0.5, 72]], 10), leaf, 0, 8, 0); }
    else if(kind === "dead"){ mesh(g, twist(46, 10), toon("#3f3327", {rim: 0.5})); for(const [a, h] of [[0.7, 30], [-0.9, 36], [2.4, 42]]) mesh(g, tubeG([[0, h, 0], [Math.cos(a)*12, h + 8, Math.sin(a)*12], [Math.cos(a)*22, h + 6, Math.sin(a)*22]], 2.2, 0.4, 8, 5), toon("#3f3327")); }
    else if(kind === "rock"){ mesh(g, blobG(seed, 0.22), toon("#8b8378", {rim: 0.6}), 0, 7, 0).scale.set(32, 22, 26); }
    else if(kind === "hay"){ mesh(g, latheG([[16, 0], [17, 6], [13, 15], [0.5, 20]], 12), toon("#b8913a", {rim: 0.6})); part(g, gTor(), toon("#7a5a2a"), 0, 8, 0, 33, 33, 6, Math.PI/2); }
    else if(kind === "rock"){ part(g, gIco(), toon("#8b8378"), 0, 8, 0, 30, 20, 24, 0.3, 0.5, 0); }
    else if(kind === "column"){ cyl(g, toon("#e7e5e4"), 0, 26, 0, 7, 52, 1, 0, 0, 10); box(g, toon("#d6d3d1"), 0, 54, 0, 18, 4, 18); }
    else if(kind === "fence"){ for(const x of [-16, 0, 16]) box(g, trunk, x, 10, 0, 3, 20, 3); box(g, trunk, 0, 14, 0, 40, 3, 2); box(g, trunk, 0, 7, 0, 40, 3, 2); }
    else if(kind === "hay"){ ball(g, toon("#b8913a"), 0, 9, 0, 34, 20, 26, 8); }
    else if(kind === "cross"){ box(g, toon("#a8a29e"), 0, 16, 0, 5, 32, 5); box(g, toon("#a8a29e"), 0, 24, 0, 18, 5, 5); }
    else if(kind === "crater"){ part(g, gTor(), toon("#57534e"), 0, 1, 0, 40, 40, 14, Math.PI/2); }
    else if(kind === "wire"){ for(const x of [-14, 14]){ box(g, toon("#3f3f46"), x, 8, 0, 2, 20, 2, 0, 0, 0.5); box(g, toon("#3f3f46"), x, 8, 0, 2, 20, 2, 0, 0, -0.5); } part(g, gTor(), toon("#52525b"), 0, 10, 0, 34, 14, 14, 0, Math.PI/2); }
    else if(kind === "ruin"){ box(g, toon("#8b8178"), 0, 20, 0, 36, 40, 10); box(g, toon("#8b8178"), -10, 46, 0, 14, 14, 10); }
    else if(kind === "sandbag"){ for(let i = 0; i < 5; i++) ball(g, toon("#c2a878"), -18 + i*9, 4, 0, 12, 8, 10); for(let i = 0; i < 4; i++) ball(g, toon("#b39867"), -14 + i*9, 11, 0, 12, 8, 10); }
    else if(kind === "lamp"){ cyl(g, toon("#52525b"), 0, 30, 0, 1.5, 60); box(g, toon("#52525b"), 6, 59, 0, 14, 2, 2); box(g, glowMat("#fef9c3"), 11, 57, 0, 5, 2, 3); }
    else if(kind === "barrier"){ box(g, toon("#e5e7eb"), 0, 7, 0, 40, 14, 8); box(g, toon("#ef4444"), 0, 10, 4.1, 40, 3, 0.2); }
    else if(kind === "crystal"){ for(let i = 0; i < 3; i++) cone(g, glowMat(["#a78bfa", "#22d3ee", "#f0abfc"][i]), -8 + i*8, 14 + i*3, 0, 5, 28 + i*6, (i - 1)*0.3, 0, 5); }
    else if(kind === "pylon"){ cyl(g, toon("#334155"), 0, 30, 0, 3, 60); ball(g, glowMat("#22d3ee"), 0, 62, 0, 8); }
    else if(kind === "grass"){ for(let i = 0; i < 4; i++) cone(g, leaf, -6 + i*4, 5, (i % 2)*3, 2, 10 + (i % 3)*3, (i - 1.5)*0.2, 0, 3); }
    mergeGroup(g); g.scale.setScalar(sc); g.traverse(o => { if(o.isMesh && !o.userData.ol){ o.castShadow = true; } });
    return g;
  }
  const ERA_PROPS = [["palm", "rock", "dead", "grass"], ["cypress", "column", "oak", "rock"], ["oak", "fence", "cross", "pine"], ["pine", "hay", "oak", "rock"],
    ["pine", "fence", "oak", "hay"], ["dead", "wire", "crater", "sandbag"], ["ruin", "sandbag", "dead", "crater"], ["lamp", "barrier", "ruin", "sandbag"], ["pylon", "crystal", "ruin", "lamp"]];

  // ===================================================================
  //  SCÈNE
  // ===================================================================
  let cv3, W3 = 0, H3 = 0, partPts, partGeo, partMat, PMAX = 900, pa, pc, ps, palpha;
  const bases = [null, null], baseKey = ["", ""], turrets = [[], []], turKey = [[], []];
  const umap = new Map();   // unité → modèle
  function init(){
    if(renderer) return true;
    if(typeof THREE === "undefined") return false;
    cv3 = document.createElement("canvas"); cv3.id = "c3d"; const stage = document.getElementById("stage"); stage.insertBefore(cv3, stage.firstChild);
    try{ renderer = new T.WebGLRenderer({canvas: cv3, antialias: true, powerPreference: "high-performance"}); }catch(e){ return false; }
    renderer.outputEncoding = T.LinearEncoding; renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
    scene = new T.Scene(); camera = new T.PerspectiveCamera(30, 1, 10, 6000);
    hemi = new T.HemisphereLight(0xcfe3ff, 0x5a4a3a, 0.75); scene.add(hemi);
    amb = new T.AmbientLight(0xffffff, 0.08); scene.add(amb);
    sun = new T.DirectionalLight(0xfff1d6, 1.1); sun.castShadow = true; sun.shadow.mapSize.set(2048, 1024);
    const sc = sun.shadow.camera; sc.left = -700; sc.right = 700; sc.top = 420; sc.bottom = -160; sc.near = 50; sc.far = 3000; sun.shadow.bias = -0.0008;
    scene.add(sun); scene.add(sun.target);
    rim = new T.DirectionalLight(0x9ecbff, 0.35); scene.add(rim); rim.position.set(0, 300, -800);
    // ciel dégradé
    skyMat = new T.ShaderMaterial({uniforms: {top: {value: C("#4f8fe0")}, mid: {value: C("#a8d4ff")}, bot: {value: C("#ffe2c2")}}, side: T.BackSide, depthWrite: false, fog: false,
      vertexShader: "varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
      fragmentShader: "uniform vec3 top; uniform vec3 mid; uniform vec3 bot; varying vec3 vP; void main(){ float h = vP.y; vec3 c = h > 0.08 ? mix(mid, top, smoothstep(0.08, 0.6, h)) : mix(bot, mid, smoothstep(-0.05, 0.08, h)); gl_FragColor = vec4(c, 1.0); }"});
    sky = new T.Mesh(new T.SphereGeometry(4500, 24, 16), skyMat); scene.add(sky);
    // étoiles
    const sp = new Float32Array(600*3); for(let i = 0; i < 600; i++){ const a = Math.random()*Math.PI*2, b = Math.random()*0.5 + 0.08, r = 4200; sp[i*3] = Math.cos(a)*Math.cos(b)*r; sp[i*3+1] = Math.sin(b)*r; sp[i*3+2] = Math.sin(a)*Math.cos(b)*r - 1500; }
    const sg = new T.BufferGeometry(); sg.setAttribute("position", new T.BufferAttribute(sp, 3));
    starPts = new T.Points(sg, new T.PointsMaterial({color: 0xffffff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false})); scene.add(starPts);
    sunSpr = new T.Sprite(new T.SpriteMaterial({map: radialTex("#fff7e0", "#ffd08a"), transparent: true, fog: false, depthWrite: false, blending: T.AdditiveBlending})); sunSpr.scale.set(520, 520, 1); scene.add(sunSpr);
    moonSpr = new T.Sprite(new T.SpriteMaterial({map: moonTex(), transparent: true, fog: false, depthWrite: false})); moonSpr.scale.set(240, 240, 1); scene.add(moonSpr);
    // sol
    groundMat = new T.MeshToonMaterial({color: C("#6b8f3a"), gradientMap: RAMP});
    ground = new T.Mesh(new T.PlaneGeometry(9000, 4000, 1, 1), groundMat); ground.rotation.x = -Math.PI/2; ground.position.set(1300, 0, -1700); ground.receiveShadow = true; scene.add(ground);
    const lane = new T.Mesh(new T.PlaneGeometry(W + 800, 96), new T.MeshToonMaterial({color: C("#3a3430"), gradientMap: RAMP})); lane.rotation.x = -Math.PI/2; lane.position.set(W/2, 0.3, 5); lane.receiveShadow = true; scene.add(lane); scene.userData.lane = lane;
    // dalles de pierre biseautées (une seule géométrie instanciée) + joints lumineux
    const tw = 56, td = 42, tileG = hullG([[-tw/2 + 4, -td/2], [tw/2 - 4, -td/2], [tw/2, -td/2 + 4], [tw/2, td/2 - 4], [tw/2 - 4, td/2], [-tw/2 + 4, td/2], [-tw/2, td/2 - 4], [-tw/2, -td/2 + 4]], 3, 1.2);
    const nx = Math.ceil((W + 800)/(tw + 3)), tiles = new T.InstancedMesh(tileG, new T.MeshToonMaterial({color: 0xffffff, gradientMap: RAMP}), nx*2), mtx = new T.Matrix4(), q = new T.Quaternion(), e3 = new T.Euler(), col = new T.Color();
    let n = 0; for(let r = 0; r < 2; r++) for(let i = 0; i < nx; i++){ const x = -400 + i*(tw + 3) + (r ? tw/2 : 0), z = r ? -21.5 : 24; e3.set(-Math.PI/2, 0, (Math.random() - 0.5)*0.04); q.setFromEuler(e3);
      mtx.compose(new T.Vector3(x, 1.2 + Math.random()*0.6, z), q, new T.Vector3(1, 1, 1)); tiles.setMatrixAt(n, mtx); col.setRGB(0.74 + Math.random()*0.12, 0.72 + Math.random()*0.1, 0.7 + Math.random()*0.1); tiles.setColorAt(n, col); n++; }
    tiles.receiveShadow = true; scene.add(tiles); scene.userData.tiles = tiles;
    const seams = new T.Group(); for(let i = 0; i < 26; i++){ const x = -300 + Math.random()*(W + 600), L = 40 + Math.random()*140; const m = new T.Mesh(gBox(), new T.MeshBasicMaterial({color: 0x86efac})); m.scale.set(L, 0.6, 1.4); m.position.set(x, 1.5, (Math.random() < 0.5 ? 1.5 : -45 + Math.random()*4)); seams.add(m); }
    scene.add(seams); scene.userData.seams = seams;
    fogC = new T.Color("#bcd6f0"); scene.fog = new T.Fog(fogC, 1400, 4200);
    // particules
    partGeo = new T.BufferGeometry(); pa = new Float32Array(PMAX*3); pc = new Float32Array(PMAX*3); ps = new Float32Array(PMAX); palpha = new Float32Array(PMAX);
    partGeo.setAttribute("position", new T.BufferAttribute(pa, 3)); partGeo.setAttribute("color", new T.BufferAttribute(pc, 3)); partGeo.setAttribute("size", new T.BufferAttribute(ps, 1)); partGeo.setAttribute("alpha", new T.BufferAttribute(palpha, 1));
    partMat = new T.ShaderMaterial({uniforms: {k: {value: 500}}, transparent: true, depthWrite: false,
      vertexShader: "attribute float size; attribute float alpha; attribute vec3 color; varying vec3 vC; varying float vA; uniform float k; void main(){ vC = color; vA = alpha; vec4 mv = modelViewMatrix*vec4(position,1.0); gl_PointSize = size*k/(-mv.z); gl_Position = projectionMatrix*mv; }",
      fragmentShader: "varying vec3 vC; varying float vA; void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d); if(r > 0.5) discard; float a = vA*smoothstep(0.5, 0.25, r); gl_FragColor = vec4(vC, a); }"});
    partPts = new T.Points(partGeo, partMat); partPts.frustumCulled = false; scene.add(partPts);
    projGroup = new T.Group(); scene.add(projGroup);
    return true;
  }
  function radialTex(c0, c1){ const c = document.createElement("canvas"); c.width = c.height = 128; const x = c.getContext("2d"); const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, c0); g.addColorStop(0.18, c0); g.addColorStop(0.3, c1 + "aa"); g.addColorStop(1, c1 + "00"); x.fillStyle = g; x.fillRect(0, 0, 128, 128); const t = new T.CanvasTexture(c); return t; }
  function moonTex(){ const c = document.createElement("canvas"); c.width = c.height = 128; const x = c.getContext("2d"); const g = x.createRadialGradient(64, 64, 20, 64, 64, 64);
    g.addColorStop(0, "#ffffffdd"); g.addColorStop(0.45, "#dbe7ff55"); g.addColorStop(1, "#dbe7ff00"); x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    x.fillStyle = "#f8fbff"; x.beginPath(); x.arc(64, 64, 26, 0, 7); x.fill(); x.fillStyle = "rgba(150,165,200,.35)"; for(const [a, b, r] of [[56, 58, 6], [72, 70, 5], [66, 52, 3]]){ x.beginPath(); x.arc(a, b, r, 0, 7); x.fill(); } return new T.CanvasTexture(c); }
  function cloudTex(){ const c = document.createElement("canvas"); c.width = 256; c.height = 128; const x = c.getContext("2d");
    for(let i = 0; i < 9; i++){ const cx = 40 + i*22 + Math.random()*10, cy = 76 - Math.sin(i/8*Math.PI)*34, r = 22 + Math.sin(i/8*Math.PI)*22; x.fillStyle = "#ffffff"; x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill(); }
    x.globalCompositeOperation = "source-atop"; const g = x.createLinearGradient(0, 30, 0, 110); g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(1, "rgba(150,170,210,.55)"); x.fillStyle = g; x.fillRect(0, 0, 256, 128);
    return new T.CanvasTexture(c); }
  let CLOUDT = null;

  // environnement (époque + races) : décor reconstruit quand il change
  function buildEnv(era, fp, fe){
    if(envGroup){ scene.remove(envGroup); } envGroup = new T.Group(); scene.add(envGroup); ambAnim = [];
    const E = ERAS[era], rnd = mulberry(era*977 + 13);
    groundMat.color = C(lerpC(E.grass || "#6b8f3a", "#3a3a32", 0.45)); scene.userData.lane.material.color = C(shade(lerpC(E.ground[0], "#5a5048", 0.5), 0.7));
    scene.userData.tiles.material.color = C(lerpC(["#b5a58a", "#d8cdb8", "#a8a29e", "#b8a58a", "#a8a29e", "#8a8378", "#8a8a8a", "#9a9a9a", "#c8d0dc"][era], "#9a948a", 0.3));
    for(const m of scene.userData.seams.children) m.material.color.set(era >= 7 ? "#67e8f9" : era >= 5 ? "#fb923c" : CRE.glow[Math.min(8, era + 2)]);
    // montagnes lointaines (silhouettes toon)
    const mcol = [lerpC(E.far, "#8fa8c8", 0.55), lerpC(E.mid, "#6f8aa8", 0.4)];
    for(let layer = 0; layer < 2; layer++){
      const z = layer ? -1500 : -2600, n = 9;
      for(let i = 0; i < n; i++){ const x = -900 + i*(W + 1800)/n + rnd()*200, h = (layer ? 260 : 520)*(0.6 + rnd()*0.7), w = (layer ? 520 : 900)*(0.7 + rnd()*0.6);
        const m = new T.Mesh(peakG(Math.floor(rnd()*50)), toon(mcol[layer], {rim: 0.5})); m.scale.set(w, h, w*0.6); m.position.set(x, h/2 - 10, z + rnd()*200); m.rotation.y = rnd()*3; envGroup.add(m); }
    }
    for(let i = 0; i < 6; i++){ const fr = new T.Group(), r = 40 + rnd()*70; mesh(fr, blobG(i + 20, 0.25), toon(mcol[1], {rim: 0.7}), 0, 0, 0).scale.set(r*2, r*0.9, r*1.6);
      mesh(fr, latheG([[r*0.9, 0], [r*0.5, -r*0.8], [0.5, -r*1.8]], 8), toon(shade(mcol[1], 0.8)), 0, -r*0.2, 0); fr.position.set(-200 + rnd()*(W + 400), 380 + rnd()*300, -700 - rnd()*700); fr.userData.ph = rnd()*6; envGroup.add(fr); ambAnim.push({type: "float", o: fr, y0: fr.position.y}); }
    // décor par époque
    const kinds = ERA_PROPS[era];
    for(let i = 0; i < 70; i++){
      const x = -300 + rnd()*(W + 600), z = -90 - rnd()*900, k = kinds[Math.floor(rnd()*kinds.length)];
      if(x > -40 && x < 260 && z > -200) continue; if(x > W - 260 && x < W + 40 && z > -200) continue;
      const p = prop(k, 0.9 + rnd()*0.9, era); p.position.set(x, 0, z); p.rotation.y = rnd()*6; envGroup.add(p);
    }
    for(let i = 0; i < 40; i++){ const p = prop("grass", 0.8 + rnd()*0.6, era); p.position.set(rnd()*W, 0, 70 + rnd()*160); envGroup.add(p); }
    // ambiance de chaque race (une moitié du champ chacune)
    for(const [f, x0, x1] of [[fp, 0, W/2], [fe, W/2, W]]){
      for(let i = 0; i < 4; i++){ const x = x0 + 120 + rnd()*(x1 - x0 - 240), z = -260 - rnd()*500; const a = ambient(f, era, rnd); a.position.set(x, 0, z); envGroup.add(a); }
    }
    // nuages animés
    if(!CLOUDT) CLOUDT = cloudTex();
    cloudGroup = new T.Group(); envGroup.add(cloudGroup);
    for(let i = 0; i < 14; i++){ const sMat = new T.SpriteMaterial({map: CLOUDT, transparent: true, depthWrite: false, fog: false, opacity: 0.95}); const s = new T.Sprite(sMat);
      const sc2 = 500 + rnd()*500; s.scale.set(sc2, sc2*0.5, 1); s.position.set(-1500 + rnd()*(W + 3000), 600 + rnd()*500, -2400 - rnd()*800); s.userData.v = 6 + rnd()*10; cloudGroup.add(s); }
  }
  function ambient(f, era, rnd){
    const g = new T.Group();
    if(f === "c"){ const tp = pivot(g, "tent", 0, 0, 0); tentacleSegs(tp, toon("#3b2a5a"), 9, 40, 34); tp.rotation.z = Math.PI; ambAnim.push({type: "tent", o: tp, ph: rnd()*6});
      const mo = new T.Group(); box(mo, toon("#2a2538"), 0, 60, 0, 34, 120, 20); box(mo, glowMat("#86efac"), 0, 70, 10.5, 8, 14, 1); mo.position.x = 120; g.add(mo); }
    else if(f === "v"){ const st = toon("#3a2f40"); box(g, st, 0, 100, 0, 46, 200, 46); cone(g, toon("#2a2030"), 0, 240, 0, 40, 80, 0, 0, 4); for(let i = 0; i < 3; i++) box(g, glowMat("#ff3b4b"), 0, 60 + i*45, 23.5, 8, 18, 1);
      const bats = new T.Group(); for(let i = 0; i < 8; i++){ const b = new T.Group(); box(b, toon("#1a1418"), 0, 0, 0, 6, 4, 4).name = "b0"; box(b, toon("#1a1418"), 0, 0, 8, 10, 1, 12).name = "b1"; box(b, toon("#1a1418"), 0, 0, -8, 10, 1, 12).name = "b2"; b.userData.i = i; bats.add(b); } bats.position.y = 300; g.add(bats); ambAnim.push({type: "bats", o: bats}); }
    else if(f === "w"){ const d = prop("dead", 2.2, era); g.add(d); ambAnim.push({type: "sway", o: d, ph: rnd()*6});
      const rk = new T.Group(); part(rk, gIco(), toon("#6b6560"), 0, 20, 0, 90, 50, 60); const wf = quad({headType: "wolf", color: "#3f3a46", legLen: 0.36, bodyLen: 0.62, bodyH: 0.24, bodyW: 0.22}); wf.scale.setScalar(70); wf.position.set(0, 42, 0); rk.add(wf); rk.position.x = 140; g.add(rk); ambAnim.push({type: "howl", o: wf, ph: rnd()*6}); }
    else if(f === "m"){ const mt = toon("#57534e"); box(g, mt, 0, 90, 0, 40, 180, 40); const gr = pivot(g, "gear", 0, 150, 22); cyl(gr, toon("#c9a14a"), 0, 0, 0, 30, 6, 1, 0, Math.PI/2, 14); for(let i = 0; i < 10; i++) box(gr, toon("#c9a14a"), Math.cos(i*0.63)*32, Math.sin(i*0.63)*32, 0, 8, 8, 6, 0, 0, i*0.63); ambAnim.push({type: "gear", o: gr});
      cyl(g, toon("#3f3f46"), 110, 120, 0, 16, 240, 0.8); ambAnim.push({type: "smoke", x: 110, y: 245, z: 0, g}); }
    else { const pole = new T.Group(); cyl(pole, toon("#3f3f46"), 0, 70, 0, 2.5, 140); const fl = pivot(pole, "flag", 0, 130, 0); box(fl, toon(f === "h" ? "#3b82f6" : "#d97706"), 30, 0, 0, 60, 34, 1); g.add(pole); ambAnim.push({type: "flag", o: fl, ph: rnd()*6});
      ambAnim.push({type: "smoke", x: 120, y: 10, z: 0, g}); }
    mergeGroup(g); return g;
  }
  function mulberry(a){ return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0)/4294967296; }; }

  // ---------------- projectiles ----------------
  let projGroup = null; const PROJ = {};
  function projMesh(kind){
    const pool = PROJ[kind] || (PROJ[kind] = {list: [], i: 0});
    if(pool.i < pool.list.length) return pool.list[pool.i++];
    const g = new T.Group();
    if(kind === "arrow" || kind === "bolt" || kind === "arrowRain" || kind === "spear"){ cyl(g, toon("#6b4a2e"), 0, 0, 0, 0.8, kind === "spear" ? 26 : 16, 1, Math.PI/2); cone(g, toon("#d4d4d8"), kind === "spear" ? 14 : 9, 0, 0, 1.8, 5, -Math.PI/2); }
    else if(kind === "bullet"){ box(g, glowMat("#fde68a"), -4, 0, 0, 12, 1.2, 1.2); }
    else if(kind === "beam" || kind === "laser"){ box(g, glowMat(kind === "laser" ? "#67e8f9" : "#bef264"), 0.5, 0, 0, 1, 3, 3); g.userData.beam = true; }
    else if(kind === "missile" || kind === "bomb"){ cyl(g, toon("#e5e7eb"), 0, 0, 0, 2.2, 16, 1, Math.PI/2); ball(g, glowMat("#fb923c"), -10, 0, 0, 5); }
    else { const col = {blood: "#e11d48", bloodball: "#9f1239", acid: "#a3e635", bile: "#84cc16", orb: "#65a30d", fire: "#fb923c", flame: "#fb923c", meteor: "#f97316", firepot: "#f59e0b", howl: "#fde68a", claw: "#fdba74", batswarm: "#1a0f14"}[kind];
      const r = {blood: 3.5, bloodball: 6.5, acid: 3.5, bile: 6, orb: 7, fire: 6, flame: 6, meteor: 9, firepot: 5, boulder: 7, rock: 6, stone: 3.5, shell: 4, ball: 5, howl: 7}[kind] || 4;
      ball(g, col ? glowMat(col) : toon(kind === "shell" || kind === "ball" ? "#27272a" : "#78716c"), 0, 0, 0, r*2, r*2, r*2, 8); }
    projGroup.add(g); pool.list.push(g); pool.i++; return g;
  }

  // ===================================================================
  //  RENDU D'UNE IMAGE
  // ===================================================================
  function resize(){ const w = Math.round(innerWidth), h = Math.round(innerHeight); const pr = Math.min(DPR_CAP, window.devicePixelRatio || 1);
    if(w !== W3 || h !== H3 || renderer.getPixelRatio() !== pr){ W3 = w; H3 = h; renderer.setPixelRatio(pr); renderer.setSize(w, h, false); camera.aspect = w/h; camera.updateProjectionMatrix(); } }
  const CAM = {dist: 0, cy: 0};
  function placeCamera(){
    const vh = (VIEW_H - VY0)*VIEWZ, cyw = vh*0.23, D = (vh/2)/Math.tan(T.MathUtils.degToRad(camera.fov/2));
    const sh = G.shake > 0.2 ? G.shake : 0;
    camera.position.set(G.cam + viewW/2 + (Math.random() - 0.5)*sh, cyw + 55 + (Math.random() - 0.5)*sh, D);
    camera.lookAt(G.cam + viewW/2, cyw + 12, 0);
    CAM.dist = D; CAM.cy = cyw;
  }
  const V = new T.Vector3();
  function w2s(x, y, z = 0){ V.set(x, GY - y, z); V.project(camera); return [(V.x*0.5 + 0.5)*cv.width, (-V.y*0.5 + 0.5)*cv.height]; }   // monde (coordonnées du jeu) → pixels du canvas 2D

  function render(){
    if(!init()) return false;
    resize(); placeCamera();
    const E = ERAS[G.p.era], D = G.day || dayInfo(), L = D.L, dusk = D.dusk;
    const key = G.p.era + G.p.fac + G.e.fac;
    if(key !== envKey){ envKey = key; buildEnv(G.p.era, G.p.fac, G.e.fac); }
    // lumière du jour façon animé : ciel bleu vif, coucher orangé, nuit bleu profond
    // l'univers d'Æonfall : ciel étrange propre à chaque époque (palette lovecraftienne), éclairci le jour, rougi au crépuscule
    const dayTop = lerpC(E.sky[0], "#5a7fb8", 0.45), dayMid = lerpC(E.sky[1], "#b9c8d8", 0.45), dayBot = lerpC(E.fog, "#e8d6c0", 0.4),
          nTop = shade(E.sky[0], 0.8), nMid = E.sky[1], nBot = lerpC(E.fog, "#1a1030", 0.5), sTop = lerpC(E.sky[0], "#3b1f4f", 0.5), sMid = "#c2603c", sBot = "#e89a5a";
    const mx3 = (a, b, c) => { let x = lerpC(b, a, L); return lerpC(x, c, dusk*0.85); };
    skyMat.uniforms.top.value.set(mx3(dayTop, nTop, sTop)); skyMat.uniforms.mid.value.set(mx3(dayMid, nMid, sMid)); skyMat.uniforms.bot.value.set(mx3(dayBot, nBot, sBot));
    sky.position.set(camera.position.x, 0, 0);
    fogC.set(mx3(lerpC(E.fog, "#b8c4d0", 0.4), lerpC(E.fog, "#0e0b1c", 0.55), "#c98a6a")); scene.fog.color = fogC;
    const fa = D.a < 0 ? D.a + Math.PI*2 : D.a, tS = Math.max(0, Math.min(1, fa/Math.PI));
    const cx = camera.position.x;
    sunSpr.position.set(cx - 1800 + 3600*tS, -200 + Math.sin(tS*Math.PI)*1500, -3400); sunSpr.material.opacity = Math.max(0, Math.min(1, (D.elev + 0.15)*4));
    const ma = ((D.a + Math.PI) % (Math.PI*2) + Math.PI*2) % (Math.PI*2), tM = Math.max(0, Math.min(1, ma/Math.PI));
    moonSpr.position.set(cx - 1800 + 3600*tM, -200 + Math.sin(tM*Math.PI)*1300, -3400); moonSpr.material.opacity = Math.max(0, Math.min(1, (0.2 - D.elev)*4));
    starPts.material.opacity = Math.max(0, 1 - L*1.6); starPts.position.x = cx;
    const night = 1 - L;
    sun.color.set(lerpC(lerpC("#9fb7ff", "#fff3dc", L), "#ffb070", dusk*0.7)); sun.intensity = 0.28 + 0.55*L;
    const sx = D.elev > -0.1 ? -900 + 1800*tS : -900 + 1800*tM; sun.position.set(cx + sx, 1300, 700); sun.target.position.set(cx, 0, 0);
    hemi.color.set(lerpC("#5a6aa8", "#cfe3ff", L)); hemi.groundColor.set(lerpC("#1c1830", "#6a5a46", L)); hemi.intensity = 0.32 + 0.22*L;
    rim.intensity = 0.18 + 0.3*night; rim.color.set(night > 0.5 ? "#8fb3ff" : "#ffffff");
    renderer.shadowMap.enabled = QUALITY > 0; sun.castShadow = QUALITY > 0;
    AU.uSunI.value = sun.intensity;
    AU.uLight.value.set(lerpC(lerpC("#6f7cb8", "#fff6ea", L), "#ffc89a", dusk*0.6)); AU.uShadow.value.set(lerpC(lerpC("#2c2c58", "#8f84b8", L), "#9a6a8a", dusk*0.5));
    AU.uRimCol.value.set(night > 0.5 ? "#9fc0ff" : lerpC("#fff1dc", "#ffb27a", dusk));
    for(const c of cloudGroup.children){ c.position.x += c.userData.v*0.016; if(c.position.x > W + 1600) c.position.x = -1600; c.material.color.set(lerpC(lerpC("#2a3160", "#ffffff", L), "#ffc7a0", dusk*0.7)); }
    for(const a of ambAnim){ const t = G.t;
      if(a.type === "tent"){ let i = 0; a.o.traverse(x => { if(x.name === "seg"){ x.rotation.z = Math.sin(t*0.6 + a.ph + i*0.5)*0.22; i++; } }); }
      else if(a.type === "bats"){ for(const b of a.o.children){ const k = t*1.2 + b.userData.i*0.8; b.position.set(Math.cos(k)*(40 + b.userData.i*6), Math.sin(k*1.3)*20, Math.sin(k)*40); b.getObjectByName("b1").rotation.x = Math.sin(t*14 + b.userData.i)*0.7; b.getObjectByName("b2").rotation.x = -Math.sin(t*14 + b.userData.i)*0.7; } }
      else if(a.type === "sway") a.o.rotation.z = Math.sin(t*0.8 + a.ph)*0.04;
      else if(a.type === "howl"){ const P = parts(a.o); if(P.head) P.head.rotation.z = Math.max(0, Math.sin(t*0.5 + a.ph))*0.9; }
      else if(a.type === "gear") a.o.rotation.z = t*0.8;
      else if(a.type === "float"){ a.o.position.y = a.y0 + Math.sin(t*0.4 + a.o.userData.ph)*12; a.o.rotation.y = t*0.05; }
      else if(a.type === "flag") a.o.rotation.y = Math.sin(t*3 + a.ph)*0.25;
    }
    // bases
    for(const s of [G.p, G.e]){
      const bk = s.era + s.fac + s.slots + s.team;
      if(bk !== baseKey[s.id]){ baseKey[s.id] = bk; if(bases[s.id]) scene.remove(bases[s.id]); const b = buildBase(s); if(s.id === 1){ b.scale.x = -1; b.position.x = W; } b.position.z = -30; scene.add(b); bases[s.id] = b; }
      const gr = bases[s.id].getObjectByName("gear"); if(gr) gr.rotation.z = G.t*0.6;
      const fl = bases[s.id].getObjectByName("flag"); if(fl) fl.rotation.y = Math.sin(G.t*3)*0.2;
      const rd = bases[s.id].getObjectByName("radar"); if(rd) rd.rotation.y = G.t*1.5;
      // tourelles
      for(let i = 0; i < 4; i++){
        const t = s.turrets[i], k2 = t && i < s.slots ? t.def.fac + t.def.era + "_" + t.def.k : "";
        if(k2 !== turKey[s.id][i]){ turKey[s.id][i] = k2; if(turrets[s.id][i]) scene.remove(turrets[s.id][i]); turrets[s.id][i] = null;
          if(k2){ const m = turretModel(t.def, s.team); const p = turretPos(s, i); m.position.set(p.x, GY - p.y - 4, 0); if(s.dir < 0) m.rotation.y = Math.PI; m.scale.setScalar(1.15); scene.add(m); turrets[s.id][i] = m; } }
        if(turrets[s.id][i] && t){ const aim = turrets[s.id][i].getObjectByName("aim"); if(aim){ aim.rotation.z = -Math.max(-0.7, Math.min(0.9, t.ang || 0)); aim.position.x = -(t.recoil || 0)*3; } }
      }
    }
    // unités
    const seen = new Set();
    for(const s of [G.p, G.e]) for(const u of s.units){
      let o = umap.get(u); if(!o){ o = instance(u.def, s.team); umap.set(u, o); scene.add(o); }
      seen.add(u);
      const z = ((u.id*37) % 9 - 4)*7 + (u.def.boss ? -10 : 0);
      o.position.set(u.x, 0, z); o.rotation.y = s.dir > 0 ? -0.45 : Math.PI + 0.45;
      const lv = u.lvl >= 4 ? 1.16 : u.lvl >= 2 ? 1.06 : 1; o.scale.setScalar(lv);
      const inner = o.children[0]; inner.rotation.z = 0; inner.position.y = 0;
      animate(inner.children[0], u, s, s.dir);
      setFlash(o, u.hit > 0);
    }
    for(const c of G.corpses){ const u = c.u; let o = umap.get(u); if(!o) continue; seen.add(u);
      const inner = o.children[0], k = Math.min(1, c.t*2.2); inner.rotation.z = k*1.35; inner.position.y = -Math.max(0, c.t - 0.6)*40; setFlash(o, false); }
    for(const [u, o] of umap) if(!seen.has(u)){ release(o); umap.delete(u); }
    // projectiles
    for(const k in PROJ) PROJ[k].i = 0;
    for(const p of G.proj){
      const m = projMesh(p.kind); m.visible = true;
      if(m.userData.beam){ const dx = p.x - p.sx, dy = -(p.y - p.sy), L2 = Math.hypot(dx, dy); m.position.set(p.sx, GY - p.sy, 10); m.scale.set(L2, 1, 1); m.rotation.z = Math.atan2(dy, dx); continue; }
      m.scale.set(1, 1, 1); m.position.set(p.x, GY - p.y, 10); const ang = Math.atan2(-(p.y - (p.py ?? p.y)), p.x - (p.px ?? p.x)); m.rotation.set(0, 0, ang);
    }
    for(const pl of G.planes){ const m = projMesh("plane_" + (pl.era || 5)); if(!m.userData.built){ m.userData.built = true; while(m.children.length) m.remove(m.children[0]); const c = toon(pl.era === 5 ? "#a8a29e" : pl.era === 6 ? "#56663a" : "#64748b");
        cyl(m, c, 0, 0, 0, 5, 56, 0.6, Math.PI/2); box(m, c, -4, 0, 0, 14, 2, 70); box(m, c, -24, 6, 0, 8, 12, 2); box(m, toon(pl.team), -4, 1.2, 0, 10, 0.5, 60); mergeGroup(m); }
      m.visible = true; m.position.set(pl.x, GY - pl.y, -60); m.rotation.y = pl.vx < 0 ? Math.PI : 0; }
    for(const t of G.tentacles){ const m = projMesh("bigtent"); if(!m.userData.built){ m.userData.built = true; while(m.children.length) m.remove(m.children[0]); const tp = pivot(m, "t", 0, 0, 0); tentacleSegs(tp, toon("#3b0764"), 8, 22, 18); tp.rotation.z = Math.PI; }
      const k = t.t < 0.25 ? t.t/0.25 : t.t > t.life - 0.4 ? Math.max(0, (t.life - t.t)/0.4) : 1; m.visible = true; m.position.set(t.x, -6, 20); m.scale.set(1, k, 1);
      let i = 0; m.traverse(x => { if(x.name === "seg"){ x.rotation.z = Math.sin(G.t*2.4 + t.ph + i*0.6)*0.3; i++; } }); }
    for(const mt of (G.meteors || [])){ if(mt.hit) continue; const m = projMesh("meteor"); const k = mt.t/mt.dur; m.visible = true; m.scale.set(2, 2, 2); m.position.set(mt.sx + (mt.x - mt.sx)*k, (GY - VY0)*(1 - k), 0); }
    for(const k in PROJ){ const P = PROJ[k]; for(let i = P.i; i < P.list.length; i++) P.list[i].visible = false; }
    // particules (fumée, étincelles, sang, débris)
    let n = 0; const col = new T.Color();
    for(const p of G.parts){ if(n >= PMAX) break; const a = Math.max(0, p.life/p.max);
      pa[n*3] = p.x; pa[n*3+1] = GY - p.y; pa[n*3+2] = 14;
      col.set(p.c && p.c.length <= 7 ? p.c : "#ffffff"); pc[n*3] = col.r; pc[n*3+1] = col.g; pc[n*3+2] = col.b;
      if(p.type === "smoke"){ ps[n] = p.r*2.2*(1 + (1 - a)*1.6); palpha[n] = a*0.55; }
      else if(p.type === "flash"){ ps[n] = p.r*2; palpha[n] = a; }
      else if(p.type === "ring"){ ps[n] = p.r*2*(1.4 - a*0.9); palpha[n] = a*0.5; }
      else { ps[n] = Math.max(3, p.r*1.6); palpha[n] = Math.min(1, a*1.5); }
      n++; }
    for(const a of ambAnim) if(a.type === "smoke" && n < PMAX - 6){ for(let j = 0; j < 6; j++){ const u = ((G.t*0.15 + j/6) % 1); const wp = new T.Vector3(a.x + u*40, a.y + u*160, a.z); a.g.localToWorld(wp);
        pa[n*3] = wp.x; pa[n*3+1] = wp.y; pa[n*3+2] = wp.z; pc[n*3] = pc[n*3+1] = pc[n*3+2] = 0.75; ps[n] = 30 + u*70; palpha[n] = 0.35*(1 - u)*Math.min(1, u*6); n++; } }
    partGeo.setDrawRange(0, n); for(const k of ["position", "color", "size", "alpha"]) partGeo.attributes[k].needsUpdate = true;
    partMat.uniforms.k.value = renderer.domElement.height/(2*Math.tan(T.MathUtils.degToRad(camera.fov/2)));
    OUTLINE.uniforms.uO.value = 1.25*renderer.getPixelRatio()/(renderer.domElement.height/2);
    renderer.render(scene, camera);
    return true;
  }
  function setFlash(o, on){ if(!!o.userData.fl === on) return; o.userData.fl = on;
    o.traverse(m => { if(!m.isMesh || m.userData.ol) return; if(on){ m.userData.m0 = m.material; m.material = FLASH; } else if(m.userData.m0){ m.material = m.userData.m0; } }); }

  // ===================================================================
  //  ICÔNES ET APERÇUS (menus, boutons, bestiaire) rendus en 3D
  // ===================================================================
  let iconR = null, iconScene, iconCam, iconLight;
  function iconSetup(){
    if(iconR) return true; if(typeof THREE === "undefined") return false;
    const c = document.createElement("canvas"); try{ iconR = new T.WebGLRenderer({canvas: c, antialias: true, alpha: true, preserveDrawingBuffer: true}); }catch(e){ return false; }
    iconR.outputEncoding = T.LinearEncoding;
    iconScene = new T.Scene(); iconCam = new T.PerspectiveCamera(26, 4/3, 1, 4000);
    iconScene.add(new T.HemisphereLight(0xdfeaff, 0x4a3a3a, 0.6)); iconLight = new T.DirectionalLight(0xfff4e0, 0.75); iconLight.position.set(300, 500, 600); iconScene.add(iconLight);
    const r2 = new T.DirectionalLight(0x9ecbff, 0.35); r2.position.set(-400, 200, -300); iconScene.add(r2);
    return true;
  }
  function drawModelTo(canvas, d, team, animT, isTurret){
    if(!iconSetup()) return false;
    const w = canvas.width, h = canvas.height; iconR.setSize(w, h, false);
    let o; if(isTurret) o = turretModel(d, team); else o = instance(d, team);
    iconScene.add(o);
    if(!isTurret){ const u = {id: 1, x: 0, walk: animT*0.35, moving: animT !== undefined, atk: 0, def: d}; const inner = o.children[0]; animate(inner.children[0], u, {dir: 1}, 1); o.rotation.y = -0.5; }
    else o.rotation.y = 0.5;
    const bb = new T.Box3().setFromObject(o), sz = bb.getSize(new T.Vector3()), ctr = bb.getCenter(new T.Vector3());
    const r = Math.max(sz.y*0.62, sz.x*0.5)*1.15, dist = r/Math.tan(T.MathUtils.degToRad(13));
    iconCam.aspect = w/h; iconCam.updateProjectionMatrix(); iconCam.position.set(ctr.x + dist*0.12, ctr.y + dist*0.12, ctr.z + dist); iconCam.lookAt(ctr.x, ctr.y, ctr.z);
    iconR.setClearColor(0x000000, 0); OUTLINE.uniforms.uO.value = 1.1/(h/2);
    const sv = [AU.uLight.value.clone(), AU.uShadow.value.clone(), AU.uRimCol.value.clone(), AU.uSunI.value];
    AU.uLight.value.set("#fff6ea"); AU.uShadow.value.set("#8f84b8"); AU.uRimCol.value.set("#fff1dc"); AU.uSunI.value = iconLight.intensity;
    iconR.render(iconScene, iconCam);
    AU.uLight.value.copy(sv[0]); AU.uShadow.value.copy(sv[1]); AU.uRimCol.value.copy(sv[2]); AU.uSunI.value = sv[3];
    const x = canvas.getContext("2d"); x.clearRect(0, 0, w, h); x.drawImage(iconR.domElement, 0, 0, w, h);
    iconScene.remove(o); if(!isTurret) release(o);
    return true;
  }
  function debugView(canvas, d, team, yaw, zoomY){ if(!iconSetup()) return; const w = canvas.width, h = canvas.height; iconR.setSize(w, h, false);
    const o = instance(d, team); iconScene.add(o); o.rotation.y = yaw; const bb = new T.Box3().setFromObject(o), sz = bb.getSize(new T.Vector3());
    const cy = bb.min.y + sz.y*zoomY, r = sz.y*0.12; iconCam.aspect = w/h; iconCam.updateProjectionMatrix(); iconCam.position.set(0, cy, r/Math.tan(T.MathUtils.degToRad(13)) + sz.z); iconCam.lookAt(0, cy, 0);
    AU.uLight.value.set("#fff6ea"); AU.uShadow.value.set("#8f84b8"); AU.uSunI.value = iconLight.intensity; OUTLINE.uniforms.uO.value = 1.1/(h/2);
    iconR.setClearColor(0x2e2b3c, 1); iconR.render(iconScene, iconCam); canvas.getContext("2d").drawImage(iconR.domElement, 0, 0); iconScene.remove(o); release(o); }
  return {render, ready, w2s, drawModelTo, init, debugView};
})();
