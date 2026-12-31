import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {preparePlates,readPlates,removePlates} from './press-plates';

test('repeated book reads check bytes and file existence and never share mutable results',()=>{
  const dir=mkdtempSync(join(tmpdir(),'wpr-plate-'));
  try{
    const clip={title:'가상 지면',source:'가상신문',date:'2026-12-30',page:'3면',summary:'모의 자료',
      image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAwCAIAAAD/zu84AAAASElEQVR4nO3RMRHAMAwEQTv8oYVCKBhDIJwbdbsAXjOn/X5nTXpG15cDF/wgSZQkShIliZJESaIkUZIoSZQkShIliZJEaTzRD5MeAvf5cMxKAAAAAElFTkSuQmCC'};
    const file=preparePlates({version:1,clips:[clip]});
    file.store(dir);
    const ref=file.ref;
    const path=join(dir,ref.id+'.json');
    const original=readFileSync(path,'utf8');
    readPlates(dir,ref)[0].title='다른 표제';
    assert.deepEqual(readPlates(dir,ref),[clip]);
    assert.throws(()=>readPlates(join(dir,'other'),ref));
    writeFileSync(path,original.replace('가상 지면','대체 지면'));
    assert.throws(()=>readPlates(dir,ref));
    writeFileSync(path,original);
    assert.deepEqual(readPlates(dir,ref),[clip]);
    removePlates(dir,ref);
    assert.throws(()=>readPlates(dir,ref));
  }finally{rmSync(dir,{recursive:true,force:true});}
});
