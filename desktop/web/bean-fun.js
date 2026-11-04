// Optional toy decorations for schematic beans, in local +X-forward, Z-up space.
(function(root){
 const parts={googlyEyes:[],mouth:[],deadEyes:[],witchHat:[],ghostWitchHat:[],squigglyArms:[],ghostSheet:[],ghostEyes:[],ghostDeadEyes:[],ghostMouth:[],spiderLegs:[],spiderDeadLegs:[],spiderFangs:[],spiderEyes:[],spiderDeadEyes:[]};
 function triangle(part,color,...points){for(const p of points)parts[part].push(...p,...color);}
 function sphere(part,c,r,color){const point=(a,b)=>[c[0]+r[0]*Math.cos(a)*Math.sin(b),c[1]+r[1]*Math.sin(a)*Math.sin(b),c[2]+r[2]*Math.cos(b)];for(let j=0;j<6;j++)for(let i=0;i<8;i++){const a=i*Math.PI/4,b=j*Math.PI/6,d=Math.PI/4,e=Math.PI/6;triangle(part,color,point(a,b),point(a+d,b),point(a+d,b+e));triangle(part,color,point(a,b),point(a+d,b+e),point(a,b+e));}}
 for(const side of [-1,1]){sphere('googlyEyes',[.105,side*.059,.705],[.035,.049,.049],[1,1,1]);sphere('googlyEyes',[.139,side*.059-.009,.698],[.009,.022,.022],[.03,.03,.03]);}
 // A small open mouth and crossed eyes share the optional googly-eye face.
 sphere('mouth',[.127,0,.615],[.012,.025,.018],[.03,.03,.03]);
 function faceStroke(y1,z1,y2,z2,part='deadEyes',x=.145){
  const length=Math.hypot(y2-y1,z2-z1),dy=-(z2-z1)/length*.006,dz=(y2-y1)/length*.006;
  const a=[x,y1+dy,z1+dz],b=[x,y2+dy,z2+dz],c=[x,y2-dy,z2-dz],d=[x,y1-dy,z1-dz];
  triangle(part,[.03,.03,.03],a,b,c);triangle(part,[.03,.03,.03],a,c,d);
 }
 function crossedEyes(part,x,z,spacing,size){for(const side of [-1,1]){const y=side*spacing;faceStroke(y-size,z-size,y+size,z+size,part,x);faceStroke(y-size,z+size,y+size,z-size,part,x);}}
 crossedEyes('deadEyes',.145,.705,.059,.026);
 // The ghost sheet's dome sits .035 above the bean top, so its hat rides higher.
 function hat(part,lift){for(let i=0;i<16;i++){const a=i*Math.PI/8,b=(i+1)*Math.PI/8,z=.715+lift,p=[.2*Math.cos(a),.2*Math.sin(a),z],q=[.2*Math.cos(b),.2*Math.sin(b),z];triangle(part,[.02,.02,.02],[0,0,z],p,q);triangle(part,[.035,.035,.035],[.13*Math.cos(a),.13*Math.sin(a),z],[.13*Math.cos(b),.13*Math.sin(b),z],[.07,0,1.055+lift]);}}
 hat('witchHat',0);hat('ghostWitchHat',.035);
 function stick(a,b,r=.011,part='squigglyArms',color=[.035,.025,.05]){
  const d=b.map((v,i)=>v-a[i]),length=Math.hypot(...d),n=d.map(v=>v/length),u=[0,-n[2],n[1]],ul=Math.hypot(...u);for(let i=0;i<3;i++)u[i]/=ul;
  const v=[n[1]*u[2]-n[2]*u[1],n[2]*u[0]-n[0]*u[2],n[0]*u[1]-n[1]*u[0]],point=(p,t)=>p.map((x,i)=>x+r*(u[i]*Math.cos(t)+v[i]*Math.sin(t)));
  for(let i=0;i<6;i++){const t=i*Math.PI/3,k=t+Math.PI/3;triangle(part,color,point(a,t),point(b,t),point(b,k));triangle(part,color,point(a,t),point(b,k),point(a,k));}
 }
 for(const side of [-1,1]){
  let previous=[0,side*.12,.51];
  for(let i=1;i<=12;i++){const t=i/12,next=[.01*Math.sin(t*Math.PI),side*(.12+.22*t),.51-.055*Math.sin(t*Math.PI)+.075*t];stick(previous,next);previous=next;}
  sphere('squigglyArms',previous,[.018,.018,.018],[.035,.025,.05]);
  for(let finger=0;finger<3;finger++)stick(previous,[previous[0],previous[1]+side*(.022+finger*.012),previous[2]+.035-finger*.011],.007);
 }
 // Ghost: a sheet of revolution with a seven-point hem, nub arms and a painted face.
 // ghostSheet's white is replaced by a pale player color (HaloBeanFunTint).
 const sheet=[];for(let k=0;k<=6;k++){const f=Math.PI/2*(1-k/6);sheet.push(()=>[.19*Math.cos(f),.55+.2*Math.sin(f)]);}
 sheet.push(()=>[.194,.42],()=>[.201,.29],()=>[.213,.17],t=>[.23+.014*Math.cos(7*t),.05-.04*Math.cos(7*t)]);
 const ring=(f,t)=>{const [r,z]=f(t);return [r*Math.cos(t),r*Math.sin(t),z];};
 for(let j=0;j<sheet.length-1;j++)for(let i=0;i<28;i++){const a=i*Math.PI/14,b=(i+1)*Math.PI/14,p=ring(sheet[j],a),q=ring(sheet[j],b),r=ring(sheet[j+1],b),s=ring(sheet[j+1],a);if(j)triangle('ghostSheet',[1,1,1],p,q,r);triangle('ghostSheet',[1,1,1],p,r,s);}
 for(const side of [-1,1]){sphere('ghostSheet',[.09,side*.19,.46],[.07,.05,.045],[1,1,1]);sphere('ghostEyes',[.17,side*.062,.62],[.014,.03,.042],[.03,.03,.03]);}
 sphere('ghostMouth',[.186,0,.5],[.012,.034,.04],[.03,.03,.03]);
 crossedEyes('ghostDeadEyes',.178,.625,.062,.028);
 // Spider: eight bent legs that curl up on death, two big eyes over four small ones, and fangs.
 const leg=[.06,.05,.08];
 for(const side of [-1,1])for(let i=0;i<4;i++){
  const angle=(40+35*i)*Math.PI/180,at=(r,z)=>[r*Math.cos(angle),side*r*Math.sin(angle),z],hip=at(.15,.42-.035*i);
  for(const [part,points]of [['spiderLegs',[hip,at(.31,.6),at(.45,.2),at(.5,0)]],['spiderDeadLegs',[hip,at(.25,.6),at(.27,.5),at(.2,.47)]]])
   for(let k=0;k<3;k++)stick(points[k],points[k+1],k===2?.009:.014,part,leg);
 }
 for(const side of [-1,1]){
  sphere('spiderFangs',[.162,side*.03,.53],[.02,.022,.022],leg);sphere('spiderFangs',[.17,side*.03,.49],[.014,.012,.032],[.93,.9,.84]);
  sphere('spiderEyes',[.152,side*.05,.6],[.028,.03,.03],[.05,.04,.07]);sphere('spiderEyes',[.179,side*.05-.01,.612],[.008,.008,.008],[1,1,1]);
  for(const [y,z]of [[.028,.665],[.075,.645]]){const r=Math.sqrt(.175**2-(z-.55)**2);sphere('spiderEyes',[Math.sqrt(r*r-y*y)-.004,side*y,z],[.013,.013,.013],[.05,.04,.07]);}
 }
 crossedEyes('spiderDeadEyes',.17,.6,.05,.024);
 root.HaloBeanFun=parts;
 root.HaloBeanFunTint={ghostSheet:.28};
 // Googly eyes replace a costume's own face; ghost takes the face when both costumes are on.
 root.HaloBeanFunVisible=(options,dead=false)=>{
  const on=name=>options[name]===true,ownFace=!on('googlyEyes'),visible=[];
  if(on('googlyEyes'))visible.push(dead?'deadEyes':'googlyEyes','mouth');
  if(on('ghost')){visible.push('ghostSheet');if(ownFace)visible.push(dead?'ghostDeadEyes':'ghostEyes','ghostMouth');}
  if(on('spider')){visible.push(dead?'spiderDeadLegs':'spiderLegs','spiderFangs');if(ownFace&&!on('ghost'))visible.push(dead?'spiderDeadEyes':'spiderEyes');}
  if(on('witchHat'))visible.push(on('ghost')?'ghostWitchHat':'witchHat');
  if(on('squigglyArms'))visible.push('squigglyArms');
  return visible;
 };
})(globalThis);
