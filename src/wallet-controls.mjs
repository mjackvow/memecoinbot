import {createWallet,unlockWallet,storedWallet,saveWallet,downloadBackup} from './trading-wallet.mjs';
const el=id=>document.getElementById(id);
export function walletControls({parent,activate,canSwitch}){
  let signer=null,file=null,epoch=0;
  const message=text=>{el('vaultStatus').textContent=text;};
  function reset(){
    epoch++;signer?.lock();signer=null;file=null;
    el('vault').close();el('password').value='';el('restoreFile').value='';
    el('autoPanel').hidden=true;el('setupAuto').textContent='Set up automatic trading';
    message('');
  }
  function close(){epoch++;el('vault').close();el('password').value='';el('restoreFile').value='';}
  el('closeVault').onclick=close;
  el('vault').addEventListener('cancel',close);
  el('setupAuto').onclick=()=>{
    if(!canSwitch())return;
    if(signer){reset();activate(null);return;}
    if(!parent())return;
    file=storedWallet(parent());
    el('unlock').textContent=file?'Unlock trading wallet':'Create trading wallet';
    el('password').autocomplete=file?'current-password':'new-password';
    message(file?'Enter the password for your trading wallet.':'Choose a new password. An encrypted backup will download when you create your wallet.');
    el('vault').showModal();
  };
  el('vaultForm').onsubmit=async event=>{
    event.preventDefault();
    const addr=parent(),attempt=++epoch;
    const password=el('password').value,backup=el('restoreFile').files[0];
    el('unlock').disabled=true;
    try{
      await navigator.locks.request('poolscope:vault:'+addr,async()=>{
        if(backup&&backup.size>4096)throw Error('Invalid backup file.');
        const existing=storedWallet(addr);
        const data=backup?JSON.parse(await backup.text()):existing||await createWallet(addr,password);
        const unlocked=await unlockWallet(addr,data,password);
        if(attempt!==epoch||addr!==parent()||!canSwitch()){unlocked.lock();return;}
        saveWallet(addr,data);file=data;signer=unlocked;
        if(!existing&&!backup)downloadBackup(data);
        close();el('autoPanel').hidden=false;
        el('tradeAddress').textContent=data.address;
        el('setupAuto').textContent='Lock & use Phantom';
        activate(signer);
      });
    }catch(e){message(e.message||'Wallet setup failed.');}
    finally{el('unlock').disabled=false;}
  };
  el('backupWallet').onclick=()=>{if(file)downloadBackup(file);};
  el('copyAddress').onclick=async()=>{try{await navigator.clipboard.writeText(file.address);el('copyStatus').textContent='Copied.';}catch{el('copyStatus').textContent='Select the address to copy it.';}};
  return {reset,get signer(){return signer;}};
}
