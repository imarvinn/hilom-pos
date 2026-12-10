// FIREBASE CONFIG
const firebaseConfig = {
    apiKey: "AIzaSyAfu260e9bNPHMBPcEtVzEJ2G2hcScNl5A",
    authDomain: "dbr-pos.firebaseapp.com",
    projectId: "dbr-pos",
    storageBucket: "dbr-pos.firebasestorage.app",
    messagingSenderId: "176532211278",
    appId: "1:176532211278:web:57d78462a3355a32ce251f"
};

// ==========================================
// DISABLE PRODUCTION DEBUGGING
// ==========================================
if (window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    console.log = function() {};
    console.warn = function() {};
    console.info = function() {};
    // Note: console.error is intentionally left active so critical crashes still report to the browser
}

// 1. SAFE INITIALIZATION CHECK
if (!firebase.apps.length) {
    firebase.initializeApp(firebaseConfig);
}
const db = firebase.firestore();
db.settings({
    experimentalAutoDetectLongPolling: true,
    useFetchStreams: false
});
const storage = typeof firebase.storage === "function" ? firebase.storage() : null;
// Enable Firebase Offline Persistence (Local Caching)
db.enablePersistence({ synchronizeTabs: true })
  .catch((err) => {
      if (err.code === 'failed-precondition') {
          console.warn("Multiple tabs open, persistence disabled.");
      } else if (err.code === 'unimplemented') {
          console.warn("Browser does not support local caching.");
      }
  });
const auth = firebase.auth();


// GLOBAL VARIABLES
let dynamicMenuRecipes = {}; 
let dynamicMenuDocs = {}; 
let activeTablesData = {};
let editingMenuId = null; 
let activeBillingTableId = null; 
let cart = {}; 
let cartTotalRaw = 0;
let currentSalesData = []; 
let currentExpensesData = [];
let isAdminUnlocked = false; 
let ADMIN_PIN = "1234";
let pendingViewId = ""; 
let pendingNavElement = null;
let currentPrintType = "";

// GLOBAL UTILITIES
function showToast(message) {
    const toast = document.getElementById("toast"); 
    if (toast) {
        toast.innerText = message; 
        toast.className = "show";
        setTimeout(() => { toast.className = toast.className.replace("show", ""); }, 3000);
    }
}

// GLOBAL UTILITIES
function sanitizeHTML(str) {
    if (typeof str !== 'string') return str;
    const temp = document.createElement('div');
    temp.textContent = str;
    return temp.innerHTML;
}



// ========================================================
// DELAYED LOADERS: Only fire these AFTER user is authorized
// ========================================================

function loadSecuritySettings() {
    db.collection("settings").doc("security").onSnapshot((doc) => {
        if (doc.exists && doc.data().adminPin) {
            ADMIN_PIN = doc.data().adminPin;
        } else {
            db.collection("settings").doc("security").set({ adminPin: "1234" }).catch(err => console.error(err));
        }
    });
}

async function initializeConfig() {
    try {
        const configRef = db.collection('config').doc('system');
        const doc = await configRef.get();
        if (!doc.exists) {
            await configRef.set({ invoiceCount: 1, zCount: 1, grandTotal: 0 });
        }
    } catch (err) {
        console.error("Config init error:", err);
    }
}

async function updatePinInDatabase(newPin) {
  try {
    await db.collection("settings").doc("security").update({
      adminPin: newPin
    });
    showToast("PIN successfully updated!");
  } catch (error) {
    console.error("Error updating PIN: ", error);
    showToast("Error updating PIN.");
  }
}

// FRONTEND SEARCH OPTIMIZATION
document.addEventListener('DOMContentLoaded', () => {
    const searchInput = document.getElementById('pos-search-bar');
    if (searchInput) {
        searchInput.addEventListener('input', debounce(handleSearch, 300));
    } else {
        console.warn("Search bar not found on this page.");
    }
});

async function compressImageFile(file, maxWidth = 600, quality = 0.8) {
  return new Promise((resolve) => {
    const img = new Image();
    const reader = new FileReader();

    reader.onload = (e) => {
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);

        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        canvas.toBlob(
          (blob) => resolve(blob || file),
          "image/jpeg",
          quality
        );
      };
      img.src = e.target.result;
    };

    reader.readAsDataURL(file);
  });
}

async function uploadMenuPhoto(file, itemId = "menu") {
  if (!file) return null;

  const processedBlob = await compressImageFile(file, 600, 0.8);
  const filePath = `menu-images/${itemId}-${Date.now()}.jpg`;
  const storageRef = storage.ref().child(filePath);

  await storageRef.put(processedBlob, { contentType: "image/jpeg" });
  const imageUrl = await storageRef.getDownloadURL();

  return { imageUrl, imagePath: filePath };
}

async function saveMenuItemWithPhoto({ id = editingMenuId, data, file = null, manualUrl = "" }) {
  const collectionRef = db.collection("menuItems"); // match your actual Firestore collection name
  const docRef = id ? collectionRef.doc(id) : collectionRef.doc();

  let photoFields = {};
  if (file) {
    photoFields = await uploadMenuPhoto(file, docRef.id);
  } else if (manualUrl && manualUrl.trim()) {
    photoFields = { imageUrl: manualUrl.trim() };
  }

  const payload = {
    ...data,
    ...photoFields,
  };

  await docRef.set(payload, { merge: true });
  showToast(id ? "Menu item updated!" : "Menu item added!");
  return docRef.id;
}

function renderPosMenuCard(item) {
  const safeName = sanitizeHTML(item.name || "Item");
  const priceNum = Number(item.price || 0).toFixed(2);
  const fallbackEmoji = item.category === "Drinks" ? "🥤" : "🍽️";

  const imageBlock = item.imageUrl
    ? `<img
         src="${sanitizeHTML(item.imageUrl)}"
         alt="${safeName}"
         class="menu-card-img"
         loading="lazy"
         onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';"
       />
       <div class="menu-card-fallback" style="display:none;">${fallbackEmoji}</div>`
    : `<div class="menu-card-fallback" style="display:flex;">${fallbackEmoji}</div>`;

  return `
    <div class="menu-card" data-id="${sanitizeHTML(item.id)}" onclick="addToCart('${sanitizeHTML(item.id)}')">
      <div class="menu-card-media">
        ${imageBlock}
      </div>
      <div class="menu-card-body">
        <div class="menu-card-title">${safeName}</div>
        <div class="menu-card-price">₱${priceNum}</div>
      </div>
    </div>
  `;
}