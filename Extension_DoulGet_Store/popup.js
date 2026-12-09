// Script pour le popup de l'extension
const DOULGET_PORT = 8765;
const DOULGET_HOST = 'localhost';

// Chrome ne remplace les __MSG_cle__ que dans le manifeste : on traduit le HTML ici.
document.querySelectorAll('body *').forEach((el) => {
  if (el.children.length === 0 && /__MSG_\w+__/.test(el.textContent)) {
    el.textContent = el.textContent.replace(/__MSG_(\w+)__/g, (m, key) => chrome.i18n.getMessage(key) || m).trim();
  }
});

const statusDiv = document.getElementById('status');
const openAppButton = document.getElementById('openApp');
const testDownloadButton = document.getElementById('testDownload');
const detectCurrentPageButton = document.getElementById('detectCurrentPage');

// Vérifier la connexion au démarrage
checkConnection();

// Vérifier périodiquement
setInterval(checkConnection, 5000);

function checkConnection() {
  fetch(`http://${DOULGET_HOST}:${DOULGET_PORT}/ping`, {
    method: 'GET',
    mode: 'cors',
    cache: 'no-cache'
  })
    .then(response => {
      if (response.ok) {
        return response.json();
      } else {
        throw new Error('Not connected');
      }
    })
    .then(data => {
      statusDiv.textContent = chrome.i18n.getMessage('statusConnected');
      statusDiv.className = 'status connected';
      openAppButton.style.display = 'none';
      testDownloadButton.style.display = 'block';
      detectCurrentPageButton.style.display = 'block';
      chrome.storage.local.set({ doulbrowserConnected: true });
    })
    .catch(error => {
      statusDiv.textContent = chrome.i18n.getMessage('statusDisconnected');
      statusDiv.className = 'status disconnected';
      openAppButton.style.display = 'block';
      testDownloadButton.style.display = 'none';
      detectCurrentPageButton.style.display = 'none';
      chrome.storage.local.set({ doulbrowserConnected: false });
      console.log('DoulGet: Erreur de connexion', error);
    });

}

openAppButton.addEventListener('click', () => {
  // Essayer d'ouvrir l'application (nécessite un protocole personnalisé)
  window.open('doulget://open', '_blank');
});

testDownloadButton.addEventListener('click', () => {
  // Tester avec une URL de test
  const testUrl = 'https://www.sample-videos.com/video123/mp4/720/big_buck_bunny_720p_1mb.mp4';
  fetch(`http://${DOULGET_HOST}:${DOULGET_PORT}/download-detected`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      type: 'download-detected',
      url: testUrl,
      filename: 'test-video.mp4',
      timestamp: Date.now()
    })
  }).then(() => {
    statusDiv.textContent = chrome.i18n.getMessage('testSuccess');
    setTimeout(checkConnection, 2000);
  }).catch(() => {
    statusDiv.textContent = chrome.i18n.getMessage('testError');
  });
});

detectCurrentPageButton.addEventListener('click', () => {
  // Obtenir l'onglet actuel et déclencher la détection
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs[0]) {
      const currentUrl = tabs[0].url;

      // Sur YouTube l'extension ne fait rien (regle du Chrome Web Store).
      if (/^https?:\/\/([^/]+\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com)\//i.test(currentUrl || '')) {
        statusDiv.textContent = chrome.i18n.getMessage('youtubeNotSupported');
        setTimeout(checkConnection, 3000);
        return;
      }
      chrome.tabs.sendMessage(tabs[0].id, { action: 'detectVideo' }, (response) => {
        if (chrome.runtime.lastError || !(response && response.success)) {
          statusDiv.textContent = chrome.i18n.getMessage('noVideoOnPage');
        } else {
          statusDiv.textContent = chrome.i18n.getMessage('videoDetected');
        }
        setTimeout(checkConnection, 2000);
      });
    }
  });
});

