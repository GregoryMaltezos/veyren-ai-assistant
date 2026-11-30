import {readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
for(const dir of ['lib','demo','tests'])for(const file of readdirSync(dir).filter(f=>f.endsWith('.mjs'))){const r=spawnSync(process.execPath,['--check',`${dir}/${file}`],{stdio:'inherit'});if(r.status)process.exit(r.status)}
console.log('JavaScript syntax checks passed.');
