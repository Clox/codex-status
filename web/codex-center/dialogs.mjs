// Shared, keyboard-accessible Tenki dialogs.
function showDialog(message, {title='Bekräfta åtgärd', confirmLabel='Fortsätt', value, input=false}={}) {
  return new Promise(resolve => {
    const previous=document.activeElement, dialog=document.createElement('dialog');
    dialog.className='client-dialog tenki-confirm-dialog';
    const heading=document.createElement('h2'); heading.textContent=title;
    heading.id='tenki-dialog-'+crypto.randomUUID(); dialog.setAttribute('aria-labelledby',heading.id);
    const description=document.createElement('p'); description.textContent=message;
    dialog.append(heading,description);
    let field;
    if (input) {
      field=document.createElement('input'); field.type='text'; field.value=value || '';
      field.setAttribute('aria-label',message); dialog.append(field);
    }
    const actions=document.createElement('div'); actions.className='tenki-dialog-actions';
    const cancel=document.createElement('button'), accept=document.createElement('button');
    cancel.type=accept.type='button'; cancel.className='button'; accept.className='button primary';
    cancel.textContent='Avbryt'; accept.textContent=confirmLabel;
    let result=input ? null : false;
    cancel.onclick=()=>dialog.close();
    accept.onclick=()=>{result=input ? field.value : true; dialog.close();};
    if (field) field.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();accept.click();}};
    actions.append(cancel,accept); dialog.append(actions); document.body.append(dialog);
    dialog.onclose=()=>{dialog.remove(); if(previous?.isConnected) previous.focus(); resolve(result);};
    dialog.onclick=e=>{if(e.target===dialog) {
      const r=dialog.getBoundingClientRect();
      if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) dialog.close();
    }};
    dialog.showModal(); (field || cancel).focus();
  });
}
export const confirmDialog=(message,options)=>showDialog(message,options);
export const promptDialog=(message,value='')=>showDialog(message,{title:'Ange uppgifter',confirmLabel:'Spara',value,input:true});
