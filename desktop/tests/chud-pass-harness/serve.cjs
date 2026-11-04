'use strict';
// Static server for the CHUD pass harness: /harness/* from this folder, everything else from
// desktop/web with a read-only fallback to desktop/generated/assets.zip (archive-only modules).
// usage: node serve.cjs [port]
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {openArchive}=require('../../tools/asset-archive.cjs');
const port=+process.argv[2]||8781,web=path.resolve(__dirname,'../../web'),archive=openArchive(path.resolve(__dirname,'../../generated/assets.zip'));
// Logical names resolve through the build inventory (one physical entry can serve several names).
const aliases=new Map(JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../generated/assets-manifest.json'),'utf8').replace(/^﻿/,'')).files.map(f=>[f.name,f.archivePath??f.name]));
const types={'.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.html':'text/html','.png':'image/png','.css':'text/css','.wasm':'application/wasm'};
http.createServer((req,res)=>{
 const url=decodeURIComponent(new URL(req.url,'http://x').pathname).replace(/^\/+/,'');
 if(url.split('/').some(p=>p==='..')){res.writeHead(400);return res.end();}
 const send=(bytes,name)=>{res.writeHead(200,{'content-type':types[path.extname(name)]||'application/octet-stream','cache-control':'no-store'});res.end(bytes);};
 try{
  if(url.startsWith('harness/'))return send(fs.readFileSync(path.join(__dirname,url.slice(8))),url);
  if(url==='slice/chud-pass-harness.html')return send(fs.readFileSync(path.join(__dirname,'index.html')),url);
  const file=path.join(web,url||'index.html');
  if(fs.existsSync(file)&&fs.statSync(file).isFile())return send(fs.readFileSync(file),file);
  const stored=aliases.get(url)??url;
  if(archive.entries.has(stored))return send(archive.read(stored),url);
  res.writeHead(404);res.end('not found: '+url);
 }catch(error){res.writeHead(500);res.end(String(error));}
}).listen(port,'127.0.0.1',()=>console.log('chud harness on http://127.0.0.1:'+port+'/harness/index.html'));
