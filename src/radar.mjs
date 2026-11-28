export function radar(feed){
  const c=document.getElementById('radar'),w=c.clientWidth,h=c.clientHeight;
  const d=window.devicePixelRatio||1;c.width=w*d;c.height=h*d;
  const g=c.getContext('2d');if(!g)return;g.scale(d,d);
  const x=w*.84,y=h*.52,R=Math.min(w*.52,h*.95);
  g.translate(x,y);
  g.strokeStyle='#485b3f';g.lineWidth=.65;
  for(let i=1;i<=5;i++){g.beginPath();g.arc(0,0,R*i/5,0,Math.PI*2);g.stroke();}
  for(let i=0;i<12;i++){const a=Math.PI*i/6;g.beginPath();g.moveTo(0,0);g.lineTo(R*Math.cos(a),R*Math.sin(a));g.stroke();}
  const sector=g.createConicGradient(-1.15,0,0);sector.addColorStop(0,'#c4f87a00');sector.addColorStop(.17,'#b1ed6940');sector.addColorStop(.171,'#c4f87a00');sector.addColorStop(1,'#c4f87a00');g.fillStyle=sector;g.beginPath();g.arc(0,0,R,0,2*Math.PI);g.fill();
  for(const p of feed.slice(0,16)){const a=p.id.charCodeAt(1)*.23,r=R*(.18+(p.id.charCodeAt(2)%72)/100);g.fillStyle='#c1ea8c';g.beginPath();g.arc(Math.cos(a)*r,Math.sin(a)*r,2.6,0,Math.PI*2);g.fill();}
  g.setTransform(d,0,0,d,0,0);const fade=g.createLinearGradient(0,0,w*.76,0);fade.addColorStop(0,'#202c21');fade.addColorStop(.55,'#202c21f0');fade.addColorStop(1,'#202c2100');g.fillStyle=fade;g.fillRect(0,0,w,h);
}
