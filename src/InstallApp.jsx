import React,{useEffect,useState} from 'react';

const installed=()=>window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone===true;
const ios=()=>/iPad|iPhone|iPod/.test(navigator.userAgent)||(/Macintosh/.test(navigator.userAgent)&&navigator.maxTouchPoints>1);

// Include in the public storefront only, never on management or checkout.
export function InstallAppButton(){
  const [prompt,setPrompt]=useState(null);
  const [done,setDone]=useState(()=>installed());
  const [help,setHelp]=useState(false);
  useEffect(()=>{
    const available=e=>{e.preventDefault();setPrompt(e)};
    const complete=()=>{setDone(true);setPrompt(null);setHelp(false)};
    window.addEventListener('beforeinstallprompt',available);
    window.addEventListener('appinstalled',complete);
    return()=>{window.removeEventListener('beforeinstallprompt',available);window.removeEventListener('appinstalled',complete)};
  },[]);
  if(done)return null;
  async function install(){
    if(!prompt){setHelp(v=>!v);return}
    try {await prompt.prompt();const choice=await prompt.userChoice;if(choice.outcome==='accepted')setDone(true);}
    catch{setHelp(true)}
    finally{setPrompt(null)}
  }
  return <div style={{maxWidth:'100%',margin:'8px 0'}}><button type="button" className="ac-outline" onClick={install} aria-expanded={help} aria-controls="install-app-help">Instalar Ice Love</button>
    {help&&<p id="install-app-help" role="status" style={{fontSize:13,lineHeight:1.5,maxWidth:'28rem'}}>{ios()?'No Safari, toque em Compartilhar e escolha Adicionar à Tela de Início.':'Abra o menu do navegador e procure Instalar aplicativo ou Adicionar à tela inicial, se disponível.'}</p>}</div>;
}
