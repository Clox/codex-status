'use strict';

fetch('/api/bootstrap').then(response => response.json()).then(bootstrap => {
  return import(bootstrap.sourceReadOnly ? '/operations.js' : '/app.js');
}).catch(error => {
  document.getElementById('page').textContent = 'Tjänsten kunde inte nås. ' + error.message;
});
