function makeWoodTexture() {
  var c = document.createElement('canvas'); c.width = 160; c.height = 100;
  var ctx = c.getContext('2d');
  ctx.fillStyle = 'rgb(128,128,128)'; ctx.fillRect(0, 0, 160, 100);
  for (var i = 0; i < 16; i++) {
    var y = i * 7 + (Math.random() * 4 - 2);
    var amp = 2 + Math.random() * 3;
    var shade = 90 + Math.random() * 70;
    ctx.strokeStyle = 'rgba(' + shade + ',' + shade + ',' + shade + ',' + (0.3 + Math.random() * 0.3) + ')';
    ctx.lineWidth = 0.6 + Math.random() * 1.4;
    ctx.beginPath(); ctx.moveTo(0, y);
    for (var x = 0; x <= 160; x += 8) { ctx.lineTo(x, y + Math.sin(x * 0.05 + i) * amp + (Math.random() * 1.5 - 0.75)); }
    ctx.stroke();
  }
  for (var k = 0; k < 2; k++) {
    var kx = 30 + Math.random() * 100, ky = 15 + Math.random() * 70;
    var grad = ctx.createRadialGradient(kx, ky, 1, kx, ky, 10);
    grad.addColorStop(0, 'rgba(60,60,60,0.5)'); grad.addColorStop(1, 'rgba(128,128,128,0)');
    ctx.fillStyle = grad; ctx.beginPath(); ctx.ellipse(kx, ky, 8, 13, 0.3, 0, Math.PI * 2); ctx.fill();
  }
  for (var n = 0; n < 500; n++) {
    var nx = Math.random() * 160, ny = Math.random() * 100;
    var v = 100 + Math.random() * 60;
    ctx.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + (Math.random() * 0.15) + ')';
    ctx.fillRect(nx, ny, 1, 1);
  }
  return c.toDataURL();
}

function makeStoneTexture() {
  var c = document.createElement('canvas'); c.width = 180; c.height = 180;
  var ctx = c.getContext('2d');
  ctx.fillStyle = 'rgb(128,128,128)'; ctx.fillRect(0, 0, 180, 180);
  for (var i = 0; i < 2600; i++) {
    var x = Math.random() * 180, y = Math.random() * 180;
    var v = 90 + Math.random() * 90;
    ctx.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + (Math.random() * 0.25) + ')';
    var s = Math.random() < 0.5 ? 1 : 2;
    ctx.fillRect(x, y, s, s);
  }
  ctx.strokeStyle = 'rgba(70,70,70,0.4)'; ctx.lineWidth = 2;
  var y2 = 0, row = 0;
  while (y2 < 180) {
    var blockH = 28 + Math.random() * 10;
    ctx.beginPath(); ctx.moveTo(0, y2); ctx.lineTo(180, y2 + (Math.random() * 4 - 2)); ctx.stroke();
    var x2 = (row % 2 === 0) ? 0 : -20;
    while (x2 < 180) {
      var blockW = 50 + Math.random() * 30;
      ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 + (Math.random() * 4 - 2), y2 + blockH); ctx.stroke();
      x2 += blockW;
    }
    y2 += blockH; row++;
  }
  return c.toDataURL();
}

document.documentElement.style.setProperty('--tex-wood', 'url(' + makeWoodTexture() + ')');
document.documentElement.style.setProperty('--tex-stone', 'url(' + makeStoneTexture() + ')');

var hearth = document.getElementById('hearth');
if (hearth) {
  for (var e = 0; e < 26; e++) {
    var ember = document.createElement('span'); ember.className = 'ember';
    ember.style.left = (28 + Math.random() * 44) + '%';
    var esize = 2 + Math.random() * 2.5;
    ember.style.width = esize + 'px';
    ember.style.height = esize + 'px';
    ember.style.animationDuration = (2.2 + Math.random() * 2.8) + 's';
    ember.style.animationDelay = (Math.random() * 4) + 's';
    hearth.appendChild(ember);
  }
}

var hero = document.getElementById('hero');
if (hero) {
  for (var h = 0; h < 6; h++) {
    var hember = document.createElement('span'); hember.className = 'ember';
    hember.style.left = (12 + Math.random() * 76) + '%';
    hember.style.bottom = '0%';
    var hsize = 2 + Math.random() * 2;
    hember.style.width = hsize + 'px';
    hember.style.height = hsize + 'px';
    hember.style.animationDuration = (3.5 + Math.random() * 3.5) + 's';
    hember.style.animationDelay = (Math.random() * 6) + 's';
    hero.appendChild(hember);
  }
}
