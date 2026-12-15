// Safe HTML escaper for inventory & asset labels
function escapeInvHTML(val) {
    return String(val ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

// --- INVENTORY LOGIC WITH PAGINATION & CATEGORY FILTER ---
let allInventoryItems = [];
let currentInvPage = 1;
const invItemsPerPage = 10; // Shows 10 items per page

let currentRepPage = 1;
const repItemsPerPage = 10;

let inventoryListener = null;

function loadInventory() {
    if (inventoryListener !== null) {
        renderInventoryPage(currentInvPage);
        renderReportPage(currentRepPage);
        if (typeof renderAmenityChecklistUI === "function") renderAmenityChecklistUI();
        return;
    }

    inventoryListener = db.collection("inventory").orderBy("name").onSnapshot((snapshot) => {
        allInventoryItems = [];
        const missingBaselineDocs = [];

        snapshot.forEach((doc) => {
            const data = doc.data();
            allInventoryItems.push({ id: doc.id, ...data });

            // Track older items that don't have shiftStartQty saved yet
            if (data.shiftStartQty === undefined || data.shiftStartQty === null) {
                missingBaselineDocs.push({ ref: doc.ref, qty: Number(data.quantity) || 0 });
            }
        });

        // One-time backfill so deductions calculate accurately on older items
        if (missingBaselineDocs.length > 0) {
            const batch = db.batch();
            missingBaselineDocs.forEach((entry) => {
                batch.update(entry.ref, { shiftStartQty: entry.qty });
            });
            batch.commit().catch((err) => console.warn("Baseline backfill skipped:", err));
        }

        // Render tables & amenity checklist live whenever Firestore updates
        renderInventoryPage(currentInvPage);
        renderReportPage(currentRepPage);
        if (typeof renderAmenityChecklistUI === "function") renderAmenityChecklistUI();
    }, (error) => {
        console.error("Error loading inventory:", error);
    });
}

// Reset "Start of Shift" quantities to current live stock (for starting a new shift)
async function syncShiftStartStock(skipConfirm = false) {
    if (!allInventoryItems.length) return showToast("No inventory items to sync.");

    if (!skipConfirm) {
        const confirmed = window.hilomConfirm
            ? await hilomConfirm("Reset 'Start of Shift' stock to match current live inventory for a new shift?")
            : confirm("Reset 'Start of Shift' stock to match current live inventory?");
        if (!confirmed) return;
    }

    try {
        const batch = db.batch();
        allInventoryItems.forEach((item) => {
            const ref = db.collection("inventory").doc(item.id);
            batch.update(ref, { shiftStartQty: Number(item.quantity) || 0 });
        });
        await batch.commit();
        showToast("Shift Stock Analysis synced to current inventory!");
    } catch (err) {
        console.error("Error syncing shift baseline:", err);
        showToast("Failed to sync shift stock.");
    }
}

// 1. RENDER LIVE TRACKER TABLE (WITH CATEGORY FILTER, SEARCH & PAGINATION)
function renderInventoryPage(page = currentInvPage) {
    const invList = document.getElementById("inventoryList");
    const paginationDiv = document.getElementById("inventoryPagination");

    if (!invList || !paginationDiv) return;

    const searchEl = document.getElementById("inventorySearchInput");
    const catFilterEl = document.getElementById("inventoryCategoryFilter");
    const searchTerm = searchEl ? searchEl.value.trim().toLowerCase() : "";
    const activeCategory = catFilterEl ? catFilterEl.value : "ALL";

    const filteredItems = allInventoryItems.filter((item) => {
        const category = item.category || "Kitchen";
        if (activeCategory !== "ALL" && category !== activeCategory) return false;

        if (!searchTerm) return true;
        const name = String(item.name || "").toLowerCase();
        const unit = String(item.unit || "").toLowerCase();
        const expiry = String(item.expiry || "").toLowerCase();
        return (
            name.includes(searchTerm) ||
            category.toLowerCase().includes(searchTerm) ||
            unit.includes(searchTerm) ||
            expiry.includes(searchTerm)
        );
    });

    invList.innerHTML = "";

    if (filteredItems.length === 0) {
        const emptyMsg = searchTerm
            ? `No inventory items matching "${escapeInvHTML(searchEl.value.trim())}".`
            : (activeCategory === "ALL"
                ? "No inventory items found."
                : `No ${escapeInvHTML(activeCategory)} items found.`);
        invList.innerHTML = `<tr><td colspan='7' style='text-align:center; color:#888; padding:15px;'>${emptyMsg}</td></tr>`;
        paginationDiv.innerHTML = "";
        return;
    }

    const totalPages = Math.ceil(filteredItems.length / invItemsPerPage) || 1;
    if (page > totalPages) page = totalPages;
    if (page < 1) page = 1;
    currentInvPage = page;

    const startIndex = (page - 1) * invItemsPerPage;
    const endIndex = startIndex + invItemsPerPage;
    const pageItems = filteredItems.slice(startIndex, endIndex);

    pageItems.forEach((item) => {
        const category = item.category || "Kitchen";
        const catBadge = category === "Housekeeping"
            ? '<span style="background:#e3f2fd; color:#1565c0; border:1px solid #bbdefb; padding:3px 8px; border-radius:12px; font-size:11px; font-weight:bold; white-space:nowrap;">Housekeeping</span>'
            : '<span style="background:#fff3e0; color:#e65100; border:1px solid #ffe0b2; padding:3px 8px; border-radius:12px; font-size:11px; font-weight:bold; white-space:nowrap;">Kitchen</span>';

        let expiryHTML = "-";
        if (item.expiry) {
            const expDate = new Date(item.expiry); const today = new Date(); today.setHours(0,0,0,0);
            const diffDays = Math.ceil((expDate - today) / (1000 * 60 * 60 * 24));
            if (diffDays < 0) { expiryHTML = `<span class="status-expired" style="color:#c62828; font-weight:bold;">Expired</span><br><small>${escapeInvHTML(item.expiry)}</small>`; }
            else if (diffDays <= 7) { expiryHTML = `<span class="status-warning" style="color:#d4a373; font-weight:bold;">Expiring Soon</span><br><small>${escapeInvHTML(item.expiry)}</small>`; }
            else { expiryHTML = `<span class="status-ok" style="color:#2e7d32; font-weight:bold;">Good</span><br><small>${escapeInvHTML(item.expiry)}</small>`; }
        }

        const unitLabel = item.unit || "";
        const lowThreshold = (unitLabel === "g" || unitLabel === "ml") ? 500 : 5;
        let statusBadge = (item.quantity || 0) <= lowThreshold
            ? '<span class="status-low" style="background:#ffebee; color:#c62828; padding:3px 8px; border-radius:12px; font-size:12px;">Low Stock</span>'
            : '<span class="status-ok" style="background:#e8f5e9; color:#2e7d32; padding:3px 8px; border-radius:12px; font-size:12px;">In Stock</span>';

        const step = (unitLabel === "g" || unitLabel === "ml") ? 100 : 1;

        invList.innerHTML += `
            <tr>
                <td><strong>${escapeInvHTML(item.name || 'Unnamed')}</strong></td>
                <td>${catBadge}</td>
                <td>
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <button onclick="updateStockQty('${escapeInvHTML(item.id)}', -${step}, ${item.quantity || 0})" style="padding: 4px 10px; background: #e0e5e0; color: #333; font-size: 14px; border-radius: 4px; border:none; cursor:pointer;">-${step}</button>
                        <span style="font-size: 16px; font-weight: bold; min-width: 55px; text-align: center;">${item.quantity || 0}${escapeInvHTML(unitLabel)}</span>
                        <button onclick="updateStockQty('${escapeInvHTML(item.id)}', ${step}, ${item.quantity || 0})" style="padding: 4px 10px; background: #e0e5e0; color: #333; font-size: 14px; border-radius: 4px; border:none; cursor:pointer;">+${step}</button>
                    </div>
                </td>
                <td>₱${(item.cost||0).toFixed(4)}/${escapeInvHTML(unitLabel) || 'unit'}</td>
                <td>${expiryHTML}</td>
                <td>${statusBadge}</td>
                <td class="no-print" style="white-space: nowrap;">
                    <button onclick="openEditInventoryModal('${escapeInvHTML(item.id)}')" style="background:transparent; color:#4a6fa5; border:1px solid #4a6fa5; padding:4px 8px; border-radius:4px; cursor:pointer; font-size:12px; font-weight:bold; margin-right:4px;">Edit</button>
                    <button class="delete-btn" style="background:transparent; color:#bd4b4b; border:1px solid #bd4b4b; border-radius:4px; cursor:pointer;" onclick="deleteItem('${escapeInvHTML(item.id)}')">✕</button>
                </td>
            </tr>
        `;
    });

    paginationDiv.innerHTML = `
        <button class="page-btn" style="padding:5px 10px; margin:0 5px;" onclick="renderInventoryPage(${page - 1})" ${page === 1 ? 'disabled' : ''}>◄ Prev</button>
        <span class="page-info" style="font-weight:bold;">Page ${page} of ${totalPages} (${filteredItems.length} items)</span>
        <button class="page-btn" style="padding:5px 10px; margin:0 5px;" onclick="renderInventoryPage(${page + 1})" ${page === totalPages ? 'disabled' : ''}>Next ►</button>
    `;
}

// 2. RENDER SHIFT ANALYSIS TABLE
function renderReportPage(page) {
    const reportList = document.getElementById("inventoryReportList");
    const paginationDiv = document.getElementById("reportPagination");

    if (!reportList || !paginationDiv) return;

    let pageItems = [];
    if (page === 'ALL') {
        pageItems = allInventoryItems;
        paginationDiv.style.display = 'none';
    } else {
        paginationDiv.style.display = 'flex';
        const totalPages = Math.ceil(allInventoryItems.length / repItemsPerPage) || 1;
        if (page > totalPages) page = totalPages;
        if (page < 1) page = 1;
        currentRepPage = page;

        const startIndex = (page - 1) * repItemsPerPage;
        const endIndex = startIndex + repItemsPerPage;
        pageItems = allInventoryItems.slice(startIndex, endIndex);

        paginationDiv.innerHTML = `
            <button class="page-btn" style="padding:5px 10px; margin:0 5px;" onclick="renderReportPage(${page - 1})" ${page === 1 ? 'disabled' : ''}>◄ Prev</button>
            <span class="page-info" style="font-weight:bold;">Page ${page} of ${totalPages}</span>
            <button class="page-btn" style="padding:5px 10px; margin:0 5px;" onclick="renderReportPage(${page + 1})" ${page === totalPages ? 'disabled' : ''}>Next ►</button>
        `;
    }

    reportList.innerHTML = "";
    pageItems.forEach((item) => {
        let startQty = item.shiftStartQty !== undefined ? item.shiftStartQty : (item.quantity || 0);
        let netChange = (item.quantity || 0) - startQty;
        let changeColor = netChange > 0 ? '#557a46' : (netChange < 0 ? '#bd4b4b' : '#666');
        let formattedChange = netChange > 0 ? `+${netChange}` : `${netChange}`;

        reportList.innerHTML += `
            <tr>
                <td><strong>${escapeInvHTML(item.name || 'Unnamed')}</strong></td>
                <td>${startQty}</td>
                <td>${item.quantity || 0}</td>
                <td style="color:${changeColor}; font-weight:bold;">${formattedChange}</td>
            </tr>
        `;
    });
}

function updateStockQty(id, change, currentQty) {
    if (currentQty + change < 0) return showToast("Quantity cannot be less than 0");
    db.collection("inventory").doc(id).update({ quantity: firebase.firestore.FieldValue.increment(change) }).catch(() => showToast("Error updating stock quantity."));
}

function updateCostInputPlaceholder() {
    const unitSelect = document.getElementById("itemUnit");
    const costModeSelect = document.getElementById("itemCostMode");
    const costInput = document.getElementById("itemCost");
    if (!unitSelect || !costModeSelect || !costInput) return;

    const unit = unitSelect.value;
    const mode = costModeSelect.value;
    const unitLabel = unit === "pcs" ? "pc" : unit;

    if (mode === "unit") {
        costInput.placeholder = `Cost / ${unitLabel} (₱)`;
        costInput.title = `Cost per 1 ${unitLabel}`;
    } else {
        costInput.placeholder = "Total Cost (₱)";
        costInput.title = "Total cost of the full quantity entered";
    }
}

// --- AUTO-CONVERTING ADD ITEM FUNCTION ---
function addItem() {
    const name = document.getElementById("itemName").value.trim();
    const category = document.getElementById("itemCategory")?.value || "Kitchen";
    const rawQty = parseFloat(document.getElementById("itemQty").value);
    const unitSelect = document.getElementById("itemUnit");
    const selectedUnit = unitSelect ? unitSelect.value : "pcs";
    const costModeSelect = document.getElementById("itemCostMode");
    const costMode = costModeSelect ? costModeSelect.value : "total";
    const costInput = parseFloat(document.getElementById("itemCost").value);
    const expiry = document.getElementById("itemExpiry").value;

    if (!name || isNaN(rawQty) || isNaN(costInput)) {
        return showToast("Please fill in a valid name, quantity, and cost.");
    }

    let finalQty = rawQty;
    let baseUnit = selectedUnit;

    if (selectedUnit === "kg") {
        finalQty = rawQty * 1000;
        baseUnit = "g";
    } else if (selectedUnit === "L") {
        finalQty = rawQty * 1000;
        baseUnit = "ml";
    }

    let costPerUnit = 0;
    if (costMode === "unit") {
        costPerUnit = (selectedUnit === "kg" || selectedUnit === "L")
            ? (costInput / 1000)
            : costInput;
    } else {
        costPerUnit = finalQty > 0 ? (costInput / finalQty) : 0;
    }

    db.collection("inventory").add({
        name: name,
        category: category,
        quantity: finalQty,
        shiftStartQty: finalQty,
        unit: baseUnit,
        cost: costPerUnit,
        expiry: expiry || null
    }).then(() => {
        document.getElementById("itemName").value = "";
        document.getElementById("itemQty").value = "";
        document.getElementById("itemCost").value = "";
        document.getElementById("itemExpiry").value = "";
        showToast(`${category} stock added successfully!`);
    }).catch(err => {
        console.error("Error adding stock:", err);
        showToast("Failed to add stock.");
    });
}

async function deleteItem(id) {
    const confirmed = window.hilomConfirm
        ? await hilomConfirm("Delete this inventory item?")
        : confirm("Delete inventory item?");
    if (confirmed) {
        try {
            const itemObj = allInventoryItems.find(i => i.id === id);
            await db.collection("inventory").doc(id).delete();
            if (typeof window.recordAuditEvent === "function") {
                window.recordAuditEvent({
                    category: "SECURITY",
                    action: "DELETE_INVENTORY",
                    tableNo: "Inventory",
                    amount: 0,
                    details: `Deleted inventory item: ${itemObj ? itemObj.name : id}`
                });
            }
            showToast("Inventory item deleted.");
        } catch (err) {
            console.error("Error deleting inventory item:", err);
            showToast("Failed to delete inventory item.");
        }
    }
}

// --- EDIT INVENTORY ITEM LOGIC ---
let editingInventoryId = null;

function openEditInventoryModal(id) {
    const item = allInventoryItems.find((i) => i.id === id);
    if (!item) return showToast("Inventory item not found.");

    editingInventoryId = id;

    document.getElementById("editInvName").value = item.name || "";

    const catSelect = document.getElementById("editInvCategory");
    if (catSelect) catSelect.value = item.category || "Kitchen";

    document.getElementById("editInvQty").value = item.quantity ?? 0;

    const unitSelect = document.getElementById("editInvUnit");
    if (unitSelect) {
        const hasUnit = Array.from(unitSelect.options).some((opt) => opt.value === item.unit);
        unitSelect.value = hasUnit ? item.unit : "pcs";
    }

    document.getElementById("editInvCost").value = Number(item.cost || 0).toFixed(4);
    document.getElementById("editInvExpiry").value = item.expiry || "";

    const titleEl = document.getElementById("editInvModalTitle");
    if (titleEl) titleEl.innerText = `Edit Item: ${item.name || ""}`;

    document.getElementById("editInventoryModal").classList.remove("hidden");
    setTimeout(() => document.getElementById("editInvName").focus(), 50);
}

function closeEditInventoryModal() {
    const modal = document.getElementById("editInventoryModal");
    if (modal) modal.classList.add("hidden");
    editingInventoryId = null;
}

async function saveInventoryEdit() {
    if (!editingInventoryId) return;

    const rawName = document.getElementById("editInvName").value.trim();
    const name = typeof sanitizeHTML === "function" ? sanitizeHTML(rawName) : rawName.replace(/[<>]/g, "");
    const category = document.getElementById("editInvCategory")?.value || "Kitchen";
    const qty = parseFloat(document.getElementById("editInvQty").value);
    const unit = document.getElementById("editInvUnit").value || "pcs";
    const cost = parseFloat(document.getElementById("editInvCost").value);
    const expiry = document.getElementById("editInvExpiry").value || null;

    if (!name || isNaN(qty) || qty < 0 || isNaN(cost) || cost < 0) {
        return showToast("Please enter a valid name, quantity, and cost.");
    }

    const oldItem = allInventoryItems.find((i) => i.id === editingInventoryId) || {};

    try {
        await db.collection("inventory").doc(editingInventoryId).update({
            name: name,
            category: category,
            quantity: qty,
            unit: unit,
            cost: cost,
            expiry: expiry
        });

        if (typeof window.recordAuditEvent === "function") {
            window.recordAuditEvent({
                category: "SECURITY",
                action: "EDIT_INVENTORY",
                tableNo: "Inventory",
                amount: qty * cost,
                details: `Updated "${oldItem.name || name}": Name [${oldItem.name || "-"} → ${name}], Category [${oldItem.category || "Kitchen"} → ${category}], Qty [${oldItem.quantity ?? 0}${oldItem.unit || ""} → ${qty}${unit}], Cost/Unit [₱${(oldItem.cost || 0).toFixed(4)} → ₱${cost.toFixed(4)}], Expiry [${oldItem.expiry || "-"} → ${expiry || "-"}].`
            });
        }

        showToast(`"${name}" updated successfully!`);
        closeEditInventoryModal();
    } catch (err) {
        console.error("Error updating inventory item:", err);
        showToast("Failed to update inventory item.");
    }
}

// --- INVENTORY TAB SWITCHER ---
function switchInvTab(tabName) {
    const liveCard = document.getElementById("liveInventoryCard");
    const reportCard = document.getElementById("inventoryReportCard");
    const assetsCard = document.getElementById("assetsCard");
    const amenityCard = document.getElementById("amenityChecklistCard");

    const btnLive = document.getElementById("tabLiveInventory");
    const btnReport = document.getElementById("tabShiftAnalysis");
    const btnAssets = document.getElementById("tabFixedAssets");
    const btnAmenities = document.getElementById("tabAmenityChecklist");

    if (!liveCard || !reportCard || !assetsCard) return;

    // 1. Reset all buttons to inactive gray
    [btnLive, btnReport, btnAssets, btnAmenities].forEach((btn) => {
        if (!btn) return;
        btn.style.backgroundColor = "#e0e5e0";
        btn.style.color = "#333";
    });

    // 2. Hide all cards
    liveCard.classList.add("hidden");
    reportCard.classList.add("hidden");
    assetsCard.classList.add("hidden");
    if (amenityCard) amenityCard.classList.add("hidden");

    // 3. Show the selected card and highlight its button
    if (tabName === "live") {
        liveCard.classList.remove("hidden");
        btnLive.style.backgroundColor = "#557a46";
        btnLive.style.color = "white";
    } else if (tabName === "analysis") {
        reportCard.classList.remove("hidden");
        btnReport.style.backgroundColor = "#8c5d3a";
        btnReport.style.color = "white";
        if (typeof loadInventory === "function") loadInventory();
        renderReportPage(currentRepPage);
    } else if (tabName === "assets") {
        assetsCard.classList.remove("hidden");
        btnAssets.style.backgroundColor = "#2b4227";
        btnAssets.style.color = "white";
        if (typeof loadAssets === "function") loadAssets();
    } else if (tabName === "amenities" && amenityCard) {
        amenityCard.classList.remove("hidden");
        if (btnAmenities) {
            btnAmenities.style.backgroundColor = "#4a6fa5";
            btnAmenities.style.color = "white";
        }
        if (typeof loadInventory === "function") loadInventory();
        if (typeof loadAmenityChecklist === "function") loadAmenityChecklist();
    }
}

// --- PRINT INVENTORY REPORT ---
function printInventoryReport() {
    renderReportPage('ALL');
    document.body.classList.add('print-inv-report');
    window.print();
    document.body.classList.remove('print-inv-report');
    renderReportPage(currentRepPage);
}

// ==========================================
// FIXED ASSETS LOGIC (WITH DEPARTMENT, ROOMS & EDITING)
// ==========================================

const ASSET_ROOMS_COLLECTION = "asset_rooms";
const DEFAULT_ASSET_ROOMS = [
    "Family Room",
    "Standard Room",
    "Kitchen",
    "Stock Room",
    "Shoreline Room",
    "Akina Room"
];

let assetRoomsListener = null;
let allAssetRooms = [];
let assetRoomsMap = {}; // { roomId: "Room Name" }
let editingAssetId = null;

async function seedDefaultAssetRooms() {
    const snap = await db.collection(ASSET_ROOMS_COLLECTION).limit(1).get();
    if (!snap.empty) return;

    const batch = db.batch();
    DEFAULT_ASSET_ROOMS.forEach((name) => {
        const ref = db.collection(ASSET_ROOMS_COLLECTION).doc();
        batch.set(ref, {
            name: name,
            createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });
    });
    await batch.commit();
}

function loadAssetRooms() {
    if (assetRoomsListener !== null) {
        renderAssetRoomDropdowns();
        renderAssetRoomsManagerList();
        return;
    }

    seedDefaultAssetRooms().catch((err) => console.warn("Asset room seed skipped:", err));

    assetRoomsListener = db.collection(ASSET_ROOMS_COLLECTION).orderBy("name").onSnapshot((snapshot) => {
        allAssetRooms = [];
        assetRoomsMap = {};
        snapshot.forEach((doc) => {
            const name = doc.data().name || "Unnamed Room";
            allAssetRooms.push({ id: doc.id, name });
            assetRoomsMap[doc.id] = name;
        });

        renderAssetRoomDropdowns();
        renderAssetRoomsManagerList();
        renderAssetsTable(currentAssetPage);
    }, (error) => {
        console.error("Error loading asset rooms:", error);
    });
}

function renderAssetRoomDropdowns() {
    const formSelect = document.getElementById("assetRoom");
    const filterSelect = document.getElementById("assetRoomFilter");

    if (formSelect) {
        const prevVal = formSelect.value;
        formSelect.innerHTML = '<option value="">-- Select Room / Location --</option>';
        allAssetRooms.forEach((r) => {
            const opt = document.createElement("option");
            opt.value = r.id;
            opt.textContent = r.name;
            formSelect.appendChild(opt);
        });
        if (prevVal && assetRoomsMap[prevVal]) formSelect.value = prevVal;
    }

    if (filterSelect) {
        const prevFilter = filterSelect.value || "ALL";
        filterSelect.innerHTML = '<option value="ALL">All Rooms</option>';
        allAssetRooms.forEach((r) => {
            const opt = document.createElement("option");
            opt.value = r.id;
            opt.textContent = r.name;
            filterSelect.appendChild(opt);
        });
        const unassignedOpt = document.createElement("option");
        unassignedOpt.value = "UNASSIGNED";
        unassignedOpt.textContent = "Unassigned";
        filterSelect.appendChild(unassignedOpt);

        filterSelect.value = (prevFilter === "ALL" || prevFilter === "UNASSIGNED" || assetRoomsMap[prevFilter])
            ? prevFilter
            : "ALL";
    }
}

function renderAssetRoomsManagerList() {
    const container = document.getElementById("assetRoomsList");
    if (!container) return;

    if (allAssetRooms.length === 0) {
        container.innerHTML = '<p style="color:#888; font-size:13px; margin:0;">No rooms added yet.</p>';
        return;
    }

    container.innerHTML = "";
    allAssetRooms.forEach((r) => {
        const row = document.createElement("div");
        row.style.cssText = "display:flex; justify-content:space-between; align-items:center; gap:8px; background:#fff; padding:8px 10px; border:1px solid #ddd; border-radius:6px;";

        const label = document.createElement("span");
        label.textContent = r.name;
        label.style.cssText = "flex:1; font-weight:600; color:#2b4227; font-size:13px;";

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.textContent = "Edit";
        editBtn.style.cssText = "background:transparent; color:#4a6fa5; border:1px solid #4a6fa5; padding:4px 8px; border-radius:4px; cursor:pointer; font-size:11px; font-weight:bold;";
        editBtn.onclick = () => editAssetRoom(r.id, r.name);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.textContent = "Delete";
        delBtn.style.cssText = "background:transparent; color:#bd4b4b; border:1px solid #bd4b4b; padding:4px 8px; border-radius:4px; cursor:pointer; font-size:11px;";
        delBtn.onclick = () => deleteAssetRoom(r.id, r.name);

        row.append(label, editBtn, delBtn);
        container.appendChild(row);
    });
}

function openAssetRoomsModal() {
    loadAssetRooms();
    document.getElementById("assetRoomsModal").classList.remove("hidden");
    setTimeout(() => document.getElementById("newAssetRoomName")?.focus(), 50);
}

function closeAssetRoomsModal() {
    const modal = document.getElementById("assetRoomsModal");
    if (modal) modal.classList.add("hidden");
}

async function addAssetRoom() {
    const input = document.getElementById("newAssetRoomName");
    if (!input) return;

    const rawName = input.value.trim();
    const name = typeof sanitizeHTML === "function" ? sanitizeHTML(rawName) : rawName.replace(/[<>]/g, "");
    if (!name) return showToast("Please enter a room name.");

    const exists = allAssetRooms.some((r) => r.name.toLowerCase() === name.toLowerCase());
    if (exists) return showToast(`"${name}" already exists.`);

    try {
        const docRef = await db.collection(ASSET_ROOMS_COLLECTION).add({
            name: name,
            createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        input.value = "";
        showToast(`Room "${name}" added!`);

        const formSelect = document.getElementById("assetRoom");
        if (formSelect) setTimeout(() => { formSelect.value = docRef.id; }, 150);
    } catch (err) {
        console.error("Error adding asset room:", err);
        showToast("Failed to add room.");
    }
}

async function editAssetRoom(roomId, currentName) {
    const rawNew = window.hilomPrompt
        ? await hilomPrompt("Edit room / location name:", currentName)
        : prompt("Edit room / location name:", currentName);
    if (!rawNew) return;

    const trimmed = (typeof sanitizeHTML === "function" ? sanitizeHTML(rawNew.trim()) : rawNew.trim().replace(/[<>]/g, ""));
    if (!trimmed || trimmed === currentName) return;

    const duplicate = allAssetRooms.some((r) => r.id !== roomId && r.name.toLowerCase() === trimmed.toLowerCase());
    if (duplicate) return showToast(`"${trimmed}" already exists.`);

    try {
        await db.collection(ASSET_ROOMS_COLLECTION).doc(roomId).update({ name: trimmed });

        const linkedSnap = await db.collection("fixed_assets").where("roomId", "==", roomId).get();
        if (!linkedSnap.empty) {
            const batch = db.batch();
            linkedSnap.forEach((doc) => batch.update(doc.ref, { roomName: trimmed }));
            await batch.commit();
        }

        showToast(`Renamed "${currentName}" to "${trimmed}".`);
    } catch (err) {
        console.error("Error renaming asset room:", err);
        showToast("Failed to rename room.");
    }
}

async function deleteAssetRoom(roomId, roomName) {
    const confirmed = window.hilomConfirm
        ? await hilomConfirm(`Delete "${roomName}" from the room list? Existing assets will remain recorded.`)
        : confirm(`Delete "${roomName}" from the room list?`);
    if (!confirmed) return;

    try {
        await db.collection(ASSET_ROOMS_COLLECTION).doc(roomId).delete();
        showToast(`Room "${roomName}" deleted.`);
    } catch (err) {
        console.error("Error deleting asset room:", err);
        showToast("Failed to delete room.");
    }
}

function openAssetModal() {
    loadAssetRooms();
    resetAssetForm();
    const titleEl = document.getElementById("assetModalTitle");
    if (titleEl) titleEl.innerText = "Add New Fixed Asset";
    document.getElementById("assetModal").classList.remove("hidden");
    setTimeout(() => document.getElementById("assetName").focus(), 50);
}

function closeAssetModal() {
    const modal = document.getElementById("assetModal");
    if (modal) modal.classList.add("hidden");
    resetAssetForm();
}

async function addAsset() {
    const rawName = document.getElementById("assetName").value.trim();
    const name = typeof sanitizeHTML === "function" ? sanitizeHTML(rawName) : rawName.replace(/[<>]/g, "");
    const category = document.getElementById("assetCategory").value;
    const deptEl = document.getElementById("assetDepartment");
    const department = deptEl ? deptEl.value : "General / Shared";
    const roomEl = document.getElementById("assetRoom");
    const roomId = roomEl ? roomEl.value : "";
    const roomName = (roomId && assetRoomsMap[roomId]) ? assetRoomsMap[roomId] : "Unassigned";
    const qty = parseInt(document.getElementById("assetQty").value);
    const cost = parseFloat(document.getElementById("assetCost").value) || 0;
    const date = document.getElementById("assetDate").value;
    const rawSerial = document.getElementById("assetSerial").value.trim() || "-";
    const serial = typeof sanitizeHTML === "function" ? sanitizeHTML(rawSerial) : rawSerial.replace(/[<>]/g, "");
    const status = document.getElementById("assetStatus").value;

    if (!name || isNaN(qty) || qty < 0) return alert("Please provide a valid name and quantity.");

    const payload = {
        name: name,
        category: category,
        department: department,
        roomId: roomId || "",
        roomName: roomName,
        quantity: qty,
        purchaseCost: cost,
        purchaseDate: date,
        serialNumber: serial,
        status: status
    };

    try {
        if (editingAssetId) {
            const oldAsset = allFixedAssetsData.find(a => a.id === editingAssetId) || {};
            payload.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
            await db.collection("fixed_assets").doc(editingAssetId).update(payload);

            if (typeof window.recordAuditEvent === "function") {
                window.recordAuditEvent({
                    category: "SECURITY",
                    action: "EDIT_ASSET",
                    tableNo: department,
                    amount: qty * cost,
                    details: `Updated fixed asset "${name}": Cat [${oldAsset.category || "-"} → ${category}], Dept [${oldAsset.department || "Unassigned"} → ${department}], Room [${oldAsset.roomName || "Unassigned"} → ${roomName}], Qty [${oldAsset.quantity ?? 0} → ${qty}], Cost [₱${(oldAsset.purchaseCost || 0).toFixed(2)} → ₱${cost.toFixed(2)}], Status [${oldAsset.status || "Active"} → ${status}].`
                });
            }

            showToast(`Asset "${name}" updated!`);
            closeAssetModal();
        } else {
            payload.createdAt = firebase.firestore.FieldValue.serverTimestamp();
            await db.collection("fixed_assets").add(payload);
            showToast(`Asset added to ${roomName} (${department})!`);
            closeAssetModal();
        }
    } catch (error) {
        console.error("Error saving asset:", error);
        alert("Failed to save asset.");
    }
}

function editAsset(id) {
    loadAssetRooms();
    const asset = allFixedAssetsData.find(a => a.id === id);
    if (!asset) return showToast("Asset record not found.");

    editingAssetId = id;

    document.getElementById("assetName").value = asset.name || "";

    const catSelect = document.getElementById("assetCategory");
    if (catSelect) {
        const hasCat = Array.from(catSelect.options).some(opt => opt.value === asset.category);
        catSelect.value = hasCat ? asset.category : "Other";
    }

    const deptSelect = document.getElementById("assetDepartment");
    if (deptSelect) {
        const hasDept = Array.from(deptSelect.options).some(opt => opt.value === asset.department);
        deptSelect.value = hasDept ? asset.department : "General / Shared";
    }

    const roomSelect = document.getElementById("assetRoom");
    if (roomSelect) {
        const hasRoom = Array.from(roomSelect.options).some(opt => opt.value === asset.roomId);
        roomSelect.value = hasRoom ? asset.roomId : "";
    }

    document.getElementById("assetQty").value = asset.quantity ?? 0;
    document.getElementById("assetCost").value = asset.purchaseCost ?? 0;
    document.getElementById("assetDate").value = asset.purchaseDate || "";
    document.getElementById("assetSerial").value = (asset.serialNumber && asset.serialNumber !== "-") ? asset.serialNumber : "";

    const statusSelect = document.getElementById("assetStatus");
    if (statusSelect) {
        const hasStatus = Array.from(statusSelect.options).some(opt => opt.value === asset.status);
        statusSelect.value = hasStatus ? asset.status : "Active";
    }

    const titleEl = document.getElementById("assetModalTitle");
    if (titleEl) titleEl.innerText = `Edit Fixed Asset: ${asset.name || ""}`;

    const submitBtn = document.getElementById("assetSubmitBtn");
    if (submitBtn) {
        submitBtn.innerText = "💾 Update Asset";
        submitBtn.style.backgroundColor = "#4a6fa5";
    }

    document.getElementById("assetModal").classList.remove("hidden");
    setTimeout(() => document.getElementById("assetName").focus(), 50);
}

function resetAssetForm() {
    editingAssetId = null;
    document.getElementById("assetName").value = "";
    document.getElementById("assetQty").value = "";
    document.getElementById("assetCost").value = "";
    document.getElementById("assetDate").value = "";
    document.getElementById("assetSerial").value = "";

    const roomSelect = document.getElementById("assetRoom");
    if (roomSelect) roomSelect.value = "";

    const statusSelect = document.getElementById("assetStatus");
    if (statusSelect) statusSelect.value = "Active";

    const submitBtn = document.getElementById("assetSubmitBtn");
    if (submitBtn) {
        submitBtn.innerText = "+ Save Asset";
        submitBtn.style.backgroundColor = "";
    }
}

let assetsListener = null;
let allFixedAssetsData = [];

function loadAssets() {
    loadAssetRooms();

    if (assetsListener !== null) {
        renderAssetsTable();
        return;
    }

    assetsListener = db.collection("fixed_assets").orderBy("name").onSnapshot(snapshot => {
        allFixedAssetsData = [];
        snapshot.forEach(doc => {
            allFixedAssetsData.push({ id: doc.id, ...doc.data() });
        });
        renderAssetsTable();
    }, error => {
        console.error("Error loading fixed assets:", error);
    });
}

window.ASSET_CATEGORY_COLORS = {
    "Linens":             { bg: "#e0f2f1", text: "#00695c", border: "#b2dfdb" },
    "Kitchenware":        { bg: "#fff3e0", text: "#e65100", border: "#ffe0b2" },
    "Furniture":          { bg: "#efebe9", text: "#5d4037", border: "#d7ccc8" },
    "Appliances":         { bg: "#e3f2fd", text: "#1565c0", border: "#bbdefb" },
    "IT/Electronics":     { bg: "#ede7f6", text: "#4527a0", border: "#d1c4e9" },
    "Decor":              { bg: "#fce4ec", text: "#ad1457", border: "#f8bbd0" },
    "Cleaning Equipment": { bg: "#e0f7fa", text: "#00838f", border: "#b2ebf2" },
    "Other":              { bg: "#eceff1", text: "#455a64", border: "#cfd8dc" }
};

window.ASSET_DEPT_COLORS = {
    "Kitchen":                 { bg: "#fbe9e7", text: "#bf360c", border: "#ffccbc" },
    "Rooms":                   { bg: "#e8f5e9", text: "#2b4227", border: "#c8e6c9" },
    "Bar":                     { bg: "#f3e5f5", text: "#6a1b9a", border: "#e1bee7" },
    "Restaurant":              { bg: "#fff8e1", text: "#8c5d3a", border: "#ffecb3" },
    "Cleaning / Housekeeping": { bg: "#e0f2f1", text: "#00695c", border: "#b2dfdb" },
    "Front Desk":              { bg: "#e8eaf6", text: "#283593", border: "#c5cae9" },
    "Maintenance":             { bg: "#fff3cd", text: "#856404", border: "#ffeeba" },
    "Admin / Office":          { bg: "#e3f2fd", text: "#0d47a1", border: "#bbdefb" },
    "General / Shared":        { bg: "#f1f8e9", text: "#558b2f", border: "#dcedc8" },
    "Unassigned":              { bg: "#f5f5f5", text: "#757575", border: "#e0e0e0" }
};

function getAssetBadgeStyle(colorMap, key) {
    const c = (colorMap && colorMap[key]) || { bg: "#eceff1", text: "#455a64", border: "#cfd8dc" };
    return `background: ${c.bg}; color: ${c.text}; border: 1px solid ${c.border}; padding: 4px 8px; border-radius: 4px; font-size: 11px; font-weight: bold; display: inline-block; white-space: nowrap;`;
}

function getAssetRoomLabel(data) {
    if (data.roomId && assetRoomsMap[data.roomId]) return assetRoomsMap[data.roomId];
    return data.roomName || "Unassigned";
}

let currentAssetPage = 1;
const assetsPerPage = 10;

function getFilteredAssets() {
    const deptFilterEl = document.getElementById("assetDeptFilter");
    const roomFilterEl = document.getElementById("assetRoomFilter");
    const searchEl = document.getElementById("assetSearchInput");

    const activeDept = deptFilterEl ? deptFilterEl.value : "ALL";
    const activeRoom = roomFilterEl ? roomFilterEl.value : "ALL";
    const searchTerm = searchEl ? searchEl.value.trim().toLowerCase() : "";

    return allFixedAssetsData.filter(data => {
        const dept = data.department || "Unassigned";
        const roomLabel = getAssetRoomLabel(data);
        const matchesDept = activeDept === "ALL" || dept === activeDept;
        if (!matchesDept) return false;

        if (activeRoom === "UNASSIGNED") {
            if (data.roomId && assetRoomsMap[data.roomId]) return false;
            if (!data.roomId && data.roomName && data.roomName !== "Unassigned") return false;
        } else if (activeRoom !== "ALL") {
            if (data.roomId !== activeRoom) return false;
        }

        if (!searchTerm) return true;
        return (
            String(data.name || "").toLowerCase().includes(searchTerm) ||
            String(data.category || "").toLowerCase().includes(searchTerm) ||
            String(dept).toLowerCase().includes(searchTerm) ||
            String(roomLabel).toLowerCase().includes(searchTerm) ||
            String(data.serialNumber || "").toLowerCase().includes(searchTerm) ||
            String(data.status || "").toLowerCase().includes(searchTerm)
        );
    });
}

function renderAssetsTable(page = currentAssetPage) {
    const list = document.getElementById("assetsList");
    const paginationDiv = document.getElementById("assetsPagination");
    if (!list) return;

    const filterEl = document.getElementById("assetDeptFilter");
    const searchEl = document.getElementById("assetSearchInput");
    const activeDept = filterEl ? filterEl.value : "ALL";
    const searchTerm = searchEl ? searchEl.value.trim() : "";

    const filteredAssets = getFilteredAssets();

    list.innerHTML = "";

    if (filteredAssets.length === 0) {
        const emptyMsg = searchTerm
            ? `No assets matching "${escapeInvHTML(searchTerm)}".`
            : (activeDept === "ALL"
                ? "No assets recorded yet."
                : `No assets recorded under ${escapeInvHTML(activeDept)}.`);
        list.innerHTML = `<tr><td colspan="10" style="text-align: center; color: #888; padding: 15px;">${emptyMsg}</td></tr>`;
        document.getElementById("assetMetricTotalUnits").innerText = "0";
        document.getElementById("assetMetricTotalValuation").innerText = "₱0.00";
        document.getElementById("assetMetricActiveUnits").innerText = "0";
        document.getElementById("assetMetricMaintUnits").innerText = "0";
        document.getElementById("assetMetricDisposedUnits").innerText = "0";
        if (paginationDiv) paginationDiv.innerHTML = "";
        return;
    }

    let totalUnits = 0;
    let totalValuation = 0;
    let activeUnits = 0;
    let maintUnits = 0;
    let disposedUnits = 0;

    filteredAssets.forEach(data => {
        const qty = data.quantity || 0;
        const cost = data.purchaseCost || 0;
        const status = data.status || "Active";

        totalUnits += qty;
        totalValuation += cost * qty;

        if (status === "Active") activeUnits += qty;
        else if (status === "Maintenance") maintUnits += qty;
        else if (status === "Disposed") disposedUnits += qty;
    });

    const totalPages = Math.ceil(filteredAssets.length / assetsPerPage) || 1;
    if (page > totalPages) page = totalPages;
    if (page < 1) page = 1;
    currentAssetPage = page;

    const startIndex = (page - 1) * assetsPerPage;
    const pageItems = filteredAssets.slice(startIndex, startIndex + assetsPerPage);

    pageItems.forEach(data => {
        const qty = data.quantity || 0;
        const cost = data.purchaseCost || 0;
        const itemTotalCost = cost * qty;
        const status = data.status || "Active";
        const department = data.department || "Unassigned";
        const roomLabel = getAssetRoomLabel(data);

        let statusColor = "#557a46"; let bgStatus = "#e8f5e9";
        if (status === "Maintenance") { statusColor = "#d4a373"; bgStatus = "#fff3cd"; }
        else if (status === "Disposed") { statusColor = "#bd4b4b"; bgStatus = "#ffebee"; }

        const roomBadgeStyle = roomLabel === "Unassigned"
            ? "background:#f5f5f5; color:#757575; border:1px solid #e0e0e0; padding:4px 8px; border-radius:4px; font-size:11px; font-weight:bold; display:inline-block; white-space:nowrap;"
            : "background:#f4ebe1; color:#8c5d3a; border:1px solid #d4a373; padding:4px 8px; border-radius:4px; font-size:11px; font-weight:bold; display:inline-block; white-space:nowrap;";

        list.innerHTML += `
            <tr style="border-bottom: 1px solid #eee;">
                <td style="padding: 10px; font-weight: bold; color: #333;">${escapeInvHTML(data.name)}</td>
                <td style="padding: 10px;"><span style="${getAssetBadgeStyle(window.ASSET_CATEGORY_COLORS, data.category)}">${escapeInvHTML(data.category)}</span></td>
                <td style="padding: 10px;"><span style="${getAssetBadgeStyle(window.ASSET_DEPT_COLORS, department)}">${escapeInvHTML(department)}</span></td>
                <td style="padding: 10px;"><span style="${roomBadgeStyle}">${escapeInvHTML(roomLabel)}</span></td>
                <td style="padding: 10px; font-weight: bold; font-size: 15px; color: #2b4227;">${qty}</td>
                <td style="padding: 10px; color: #555;">₱${cost.toFixed(2)}<br><small style="color:#888;">(Tot: ₱${itemTotalCost.toFixed(2)})</small></td>
                <td style="padding: 10px; color: #888; font-family: monospace;">${escapeInvHTML(data.serialNumber || "-")}</td>
                <td style="padding: 10px;"><span style="background: ${bgStatus}; color: ${statusColor}; padding: 4px 8px; border-radius: 4px; font-size: 11px; font-weight: bold;">${escapeInvHTML(status)}</span></td>
                <td style="padding: 10px; color: #666;">${escapeInvHTML(data.purchaseDate || "-")}</td>
                <td class="no-print" style="padding: 10px; white-space: nowrap;">
                    <button onclick="updateAssetQty('${escapeInvHTML(data.id)}', ${qty}, 1)" style="background: #557a46; color: white; border: none; padding: 4px 8px; border-radius: 4px; cursor: pointer; font-weight: bold;">+1</button>
                    <button onclick="updateAssetQty('${escapeInvHTML(data.id)}', ${qty}, -1)" style="background: #d4a373; color: white; border: none; padding: 4px 8px; border-radius: 4px; cursor: pointer; font-weight: bold; margin-left: 2px;">-1</button>
                    <button onclick="editAsset('${escapeInvHTML(data.id)}')" style="background: transparent; color: #4a6fa5; border: 1px solid #4a6fa5; padding: 4px 8px; border-radius: 4px; cursor: pointer; margin-left: 5px; font-size: 11px; font-weight: bold;">Edit</button>
                    <button onclick="deleteAsset('${escapeInvHTML(data.id)}')" style="background: transparent; color: #bd4b4b; border: 1px solid #bd4b4b; padding: 4px 8px; border-radius: 4px; cursor: pointer; margin-left: 4px; font-size: 11px;">Remove</button>
                </td>
            </tr>
        `;
    });

    document.getElementById("assetMetricTotalUnits").innerText = totalUnits;
    document.getElementById("assetMetricTotalValuation").innerText = `₱${totalValuation.toLocaleString('en-PH', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
    document.getElementById("assetMetricActiveUnits").innerText = activeUnits;
    document.getElementById("assetMetricMaintUnits").innerText = maintUnits;
    document.getElementById("assetMetricDisposedUnits").innerText = disposedUnits;

    if (paginationDiv) {
        paginationDiv.innerHTML = `
            <button class="page-btn" style="padding:5px 10px; margin:0 5px;" onclick="renderAssetsTable(${page - 1})" ${page === 1 ? 'disabled' : ''}>◄ Prev</button>
            <span class="page-info" style="font-weight:bold;">Page ${page} of ${totalPages} (${filteredAssets.length} items)</span>
            <button class="page-btn" style="padding:5px 10px; margin:0 5px;" onclick="renderAssetsTable(${page + 1})" ${page === totalPages ? 'disabled' : ''}>Next ►</button>
        `;
    }
}

async function updateAssetQty(id, currentQty, change) {
    const newQty = currentQty + change;
    if (newQty < 0) return;
    try {
        await db.collection("fixed_assets").doc(id).update({ quantity: newQty });
    } catch (error) {
        console.error("Error updating qty:", error);
    }
}

async function deleteAsset(id) {
    const confirmed = window.hilomConfirm
        ? await hilomConfirm("Are you sure you want to permanently remove this asset?")
        : confirm("Are you sure you want to permanently remove this asset?");
    if (confirmed) {
        try {
            const assetObj = allFixedAssetsData.find(a => a.id === id);
            await db.collection("fixed_assets").doc(id).delete();
            if (editingAssetId === id) resetAssetForm();
            if (typeof window.recordAuditEvent === "function") {
                window.recordAuditEvent({
                    category: "SECURITY",
                    action: "DELETE_ASSET",
                    tableNo: assetObj ? (assetObj.department || "Fixed Assets") : "Fixed Assets",
                    amount: assetObj ? ((assetObj.quantity || 0) * (assetObj.purchaseCost || 0)) : 0,
                    details: `Removed fixed asset: ${assetObj ? `${assetObj.name} (${assetObj.category}, Room: ${getAssetRoomLabel(assetObj)}, Qty ${assetObj.quantity || 0})` : id}`
                });
            }
            showToast("Asset removed.");
        } catch (error) {
            console.error("Error deleting asset:", error);
        }
    }
}

function printAssetReport() {
    const deptFilterEl = document.getElementById("assetDeptFilter");
    const roomFilterEl = document.getElementById("assetRoomFilter");
    const activeDept = deptFilterEl ? deptFilterEl.value : "ALL";
    const activeRoom = roomFilterEl ? roomFilterEl.value : "ALL";
    const itemsToPrint = getFilteredAssets();

    if (itemsToPrint.length === 0) return showToast("No asset data available to print.");

    let totalVal = 0;
    let totalUnits = 0;
    let tableRows = "";

    itemsToPrint.forEach(item => {
        let subtotal = (item.quantity || 0) * (item.purchaseCost || 0);
        totalVal += subtotal;
        totalUnits += (item.quantity || 0);
        const roomLabel = getAssetRoomLabel(item);

        tableRows += `
            <tr>
                <td style="border: 1px solid #ccc; padding: 8px;"><b>${escapeInvHTML(item.name)}</b></td>
                <td style="border: 1px solid #ccc; padding: 8px;"><span style="${getAssetBadgeStyle(window.ASSET_CATEGORY_COLORS, item.category)} -webkit-print-color-adjust: exact; print-color-adjust: exact;">${escapeInvHTML(item.category)}</span></td>
                <td style="border: 1px solid #ccc; padding: 8px;"><span style="${getAssetBadgeStyle(window.ASSET_DEPT_COLORS, item.department || "Unassigned")} -webkit-print-color-adjust: exact; print-color-adjust: exact;">${escapeInvHTML(item.department || "Unassigned")}</span></td>
                <td style="border: 1px solid #ccc; padding: 8px;">${escapeInvHTML(roomLabel)}</td>
                <td style="border: 1px solid #ccc; padding: 8px; text-align: center;">${item.quantity || 0}</td>
                <td style="border: 1px solid #ccc; padding: 8px; text-align: right;">₱${(item.purchaseCost || 0).toFixed(2)}</td>
                <td style="border: 1px solid #ccc; padding: 8px; text-align: right;">₱${subtotal.toFixed(2)}</td>
                <td style="border: 1px solid #ccc; padding: 8px; text-align: center;">${escapeInvHTML(item.status || "Active")}</td>
                <td style="border: 1px solid #ccc; padding: 8px; text-align: center;">${escapeInvHTML(item.serialNumber || "-")}</td>
            </tr>
        `;
    });

    const deptSubtitle = activeDept === "ALL" ? "All Departments" : `Department: ${escapeInvHTML(activeDept)}`;
    const roomSubtitle = activeRoom === "ALL"
        ? "All Rooms"
        : (activeRoom === "UNASSIGNED" ? "Room: Unassigned" : `Room: ${escapeInvHTML(assetRoomsMap[activeRoom] || "Selected Room")}`);

    const printWin = window.open('', '_blank', 'width=1000,height=700');
    printWin.document.write(`
        <html>
        <head>
            <title>Fixed Assets & Capital Inventory Report</title>
            <style>
                body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 30px; color: #333; }
                h2, h4 { margin: 5px 0; color: #2b4227; text-align: center; }
                table { width: 100%; border-collapse: collapse; margin-top: 20px; font-size: 13px; }
                th { background-color: #f1f8e9; border: 1px solid #ccc; padding: 8px; text-align: left; }
                .total-bar { margin-top: 20px; padding: 15px; background: #e8f5e9; border: 1px solid #c8dac8; display: flex; justify-content: space-between; font-weight: bold; }
            </style>
        </head>
        <body>
            <div style="border-bottom: 2px solid #2b4227; padding-bottom: 10px; margin-bottom: 20px;">
                <h2>HILOM RESORT - FIXED ASSETS REGISTER & VALUATION</h2>
                <h4>${deptSubtitle} &nbsp;|&nbsp; ${roomSubtitle} &nbsp;|&nbsp; Generated on: ${new Date().toLocaleString()}</h4>
            </div>
            <table>
                <thead>
                    <tr>
                        <th>Asset Name</th>
                        <th>Category</th>
                        <th>Department</th>
                        <th>Room / Location</th>
                        <th style="text-align: center;">Qty</th>
                        <th style="text-align: right;">Unit Cost</th>
                        <th style="text-align: right;">Total Value</th>
                        <th style="text-align: center;">Status</th>
                        <th style="text-align: center;">Serial No.</th>
                    </tr>
                </thead>
                <tbody>
                    ${tableRows}
                </tbody>
            </table>
            <div class="total-bar">
                <span>Total Recorded Assets: ${totalUnits} Units</span>
                <span>Combined Asset Value: ₱${totalVal.toLocaleString('en-PH', {minimumFractionDigits: 2})}</span>
            </div>
        </body>
        </html>
    `);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => { printWin.print(); printWin.close(); }, 350);
}

// ==========================================
// ROOM AMENITY CHECKLIST (CONNECTED TO LIVE INVENTORY)
// ==========================================

let amenityChecklistListener = null;
let amenityChecklistItems = []; // [{ inventoryId, name, defaultQty, unit }]
let isAmenityConfigMode = false;

function loadAmenityChecklist() {
    if (amenityChecklistListener !== null) {
        renderAmenityChecklistUI();
        return;
    }

    amenityChecklistListener = db.collection("settings").doc("amenity_checklist").onSnapshot((doc) => {
        amenityChecklistItems = (doc.exists && Array.isArray(doc.data().items))
            ? doc.data().items
            : [];
        renderAmenityChecklistUI();
    }, (err) => {
        console.error("Error loading amenity checklist:", err);
        const container = document.getElementById("amenityChecklistContainer");
        if (container) container.innerHTML = '<p style="color:#bd4b4b; font-size:13px; text-align:center;">Unable to load checklist. Check Firestore rules for settings/amenity_checklist.</p>';
    });
}

function toggleAmenityConfigMode() {
    isAmenityConfigMode = !isAmenityConfigMode;
    document.getElementById("amenityIssueView")?.classList.toggle("hidden", isAmenityConfigMode);
    document.getElementById("amenityConfigView")?.classList.toggle("hidden", !isAmenityConfigMode);

    const btn = document.getElementById("toggleAmenityConfigBtn");
    if (btn) btn.innerText = isAmenityConfigMode ? "← Back to Checklist" : "⚙️ Manage Checklist Items";

    renderAmenityChecklistUI();
}

function renderAmenityChecklistUI() {
    renderAmenityIssueRows();
    renderAmenityConfigRows();
}

function renderAmenityIssueRows() {
    const container = document.getElementById("amenityChecklistContainer");
    if (!container) return;

    if (amenityChecklistItems.length === 0) {
        container.innerHTML = `
            <div style="text-align:center; padding:20px; background:#f9f9f9; border:1px dashed #ccc; border-radius:8px; color:#666; font-size:13px;">
                No toiletries in your checklist yet.<br>
                Add Toothbrush, Toothpaste, Shampoo, Conditioner, or Body Wash in <strong>Live Inventory Tracker</strong> (as <strong>Housekeeping</strong>) first, then click <strong>⚙️ Manage Checklist Items</strong> above to link them here.
            </div>`;
        return;
    }

    container.innerHTML = "";
    amenityChecklistItems.forEach((cfg, idx) => {
        const live = allInventoryItems.find((i) => i.id === cfg.inventoryId);
        const stockQty = live ? (Number(live.quantity) || 0) : 0;
        const unit = live ? (live.unit || "pcs") : (cfg.unit || "pcs");
        const isOut = !live || stockQty <= 0;
        const defaultQty = Math.min(Number(cfg.defaultQty) || 1, Math.max(stockQty, 1));

        const row = document.createElement("div");
        row.style.cssText = `display:flex; align-items:center; justify-content:space-between; gap:10px; padding:10px 12px; border:1px solid ${isOut ? "#f5c6cb" : "#d5e2d5"}; background:${isOut ? "#fff5f5" : "#f9fbf9"}; border-radius:8px;`;

        row.innerHTML = `
            <label style="display:flex; align-items:center; gap:10px; flex:1; cursor:pointer; margin:0;">
                <input type="checkbox" class="amenity-check-item" data-index="${idx}" ${isOut ? "disabled" : ""} style="width:19px; height:19px; margin:0; cursor:pointer;">
                <div>
                    <div style="font-weight:bold; color:#2b4227; font-size:14px;">${escapeInvHTML(live ? live.name : cfg.name)}</div>
                    <div style="font-size:11px; color:${isOut ? "#bd4b4b" : "#666"};">
                        ${isOut ? "Out of stock in Live Inventory" : `Available in Inventory: ${stockQty}${escapeInvHTML(unit)}`}
                    </div>
                </div>
            </label>
            <div style="display:flex; align-items:center; gap:6px;">
                <button type="button" onclick="adjustAmenityRowQty(${idx}, -1)" ${isOut ? "disabled" : ""} style="padding:5px 10px; background:#e0e5e0; color:#333; border:none; border-radius:4px; cursor:pointer; font-weight:bold;">-</button>
                <input type="number" id="amenityQty-${idx}" value="${isOut ? 0 : defaultQty}" min="1" max="${Math.max(stockQty, 1)}" ${isOut ? "disabled" : ""} style="width:55px; text-align:center; padding:5px; margin:0; border:1px solid #ccc; border-radius:4px; font-weight:bold;">
                <button type="button" onclick="adjustAmenityRowQty(${idx}, 1)" ${isOut ? "disabled" : ""} style="padding:5px 10px; background:#e0e5e0; color:#333; border:none; border-radius:4px; cursor:pointer; font-weight:bold;">+</button>
            </div>
        `;
        container.appendChild(row);
    });
}

function setAllAmenityChecks(checkedState) {
    document.querySelectorAll(".amenity-check-item").forEach((cb) => {
        if (!cb.disabled) cb.checked = checkedState;
    });
}

function adjustAmenityRowQty(idx, delta) {
    const input = document.getElementById(`amenityQty-${idx}`);
    if (!input || input.disabled) return;
    const max = parseInt(input.max) || 999;
    input.value = Math.max(1, Math.min(max, (parseInt(input.value) || 1) + delta));

    const checkbox = document.querySelector(`.amenity-check-item[data-index="${idx}"]`);
    if (checkbox && !checkbox.disabled) checkbox.checked = true;
}

async function confirmAmenityDeduction() {
    const roomNote = (document.getElementById("amenityRoomNote")?.value || "").trim() || "Room Check-In";
    const checkedBoxes = document.querySelectorAll(".amenity-check-item:checked");
    if (!checkedBoxes.length) return showToast("Check at least one item to deduct.");

    const deductions = [];
    for (const cb of checkedBoxes) {
        const idx = parseInt(cb.dataset.index);
        const cfg = amenityChecklistItems[idx];
        const live = cfg && allInventoryItems.find((i) => i.id === cfg.inventoryId);
        const qty = parseInt(document.getElementById(`amenityQty-${idx}`)?.value) || 0;

        if (!live || qty <= 0) continue;
        if (qty > (Number(live.quantity) || 0)) {
            return showToast(`Not enough stock for ${live.name} (Available: ${live.quantity}).`);
        }
        deductions.push({
            id: live.id,
            name: live.name,
            cost: Number(live.cost) || 0,
            deductQty: qty
        });
    }

    if (!deductions.length) return showToast("No valid items selected.");

    const btn = document.getElementById("confirmAmenityDeductBtn");
    if (btn) { btn.disabled = true; btn.innerText = "Deducting..."; }

    try {
        const batch = db.batch();
        let totalCost = 0;
        const summary = [];

        deductions.forEach((d) => {
            const ref = db.collection("inventory").doc(d.id);
            batch.update(ref, { quantity: firebase.firestore.FieldValue.increment(-d.deductQty) });
            totalCost += d.deductQty * d.cost;
            summary.push(`${d.deductQty}x ${d.name}`);
        });

        await batch.commit();

        if (typeof window.recordAuditEvent === "function") {
            window.recordAuditEvent({
                category: "SECURITY",
                action: "AMENITY_DEDUCTED",
                tableNo: roomNote,
                amount: totalCost,
                details: `Checklist deduction (${roomNote}): ${summary.join(", ")}`
            });
        }

        const noteEl = document.getElementById("amenityRoomNote");
        if (noteEl) noteEl.value = "";
        setAllAmenityChecks(false);
        showToast(`Deducted: ${summary.join(", ")}`);
    } catch (err) {
        console.error("Error deducting amenities:", err);
        showToast("Failed to deduct items from inventory.");
    } finally {
        if (btn) { btn.disabled = false; btn.innerText = "✓ Deduct Selected Items from Inventory"; }
    }
}

function renderAmenityConfigRows() {
    const picker = document.getElementById("amenityInvPicker");
    const list = document.getElementById("amenityConfigList");
    if (!picker || !list) return;

    const linkedIds = new Set(amenityChecklistItems.map((i) => i.inventoryId));
    picker.innerHTML = '<option value="">-- Pick Item from Live Inventory --</option>';

    // Show Housekeeping items first, then Kitchen
    const sortedInv = [...allInventoryItems].sort((a, b) => {
        const aIsHk = (a.category || "Kitchen") === "Housekeeping" ? 0 : 1;
        const bIsHk = (b.category || "Kitchen") === "Housekeeping" ? 0 : 1;
        if (aIsHk !== bIsHk) return aIsHk - bIsHk;
        return String(a.name || "").localeCompare(String(b.name || ""));
    });

    sortedInv.forEach((inv) => {
        if (linkedIds.has(inv.id)) return;
        const cat = inv.category || "Kitchen";
        const opt = document.createElement("option");
        opt.value = inv.id;
        opt.textContent = `[${cat}] ${inv.name} (${inv.quantity || 0}${inv.unit || "pcs"})`;
        picker.appendChild(opt);
    });

    if (amenityChecklistItems.length === 0) {
        list.innerHTML = '<p style="color:#888; font-size:13px; margin:0;">No checklist items configured yet.</p>';
        return;
    }

    list.innerHTML = "";
    amenityChecklistItems.forEach((cfg, idx) => {
        const live = allInventoryItems.find((i) => i.id === cfg.inventoryId);
        const row = document.createElement("div");
        row.style.cssText = "display:flex; justify-content:space-between; align-items:center; gap:8px; background:#fff; padding:8px 10px; border:1px solid #ddd; border-radius:6px;";
        row.innerHTML = `
            <span style="flex:1; font-weight:600; color:#2b4227; font-size:13px;">
                ${escapeInvHTML(live ? live.name : cfg.name)}
                <small style="color:#666; font-weight:normal;">(Default qty: ${cfg.defaultQty})</small>
            </span>
            <button type="button" onclick="removeAmenityFromChecklist(${idx})" style="background:transparent; color:#bd4b4b; border:1px solid #bd4b4b; padding:4px 8px; border-radius:4px; cursor:pointer; font-size:11px;">Remove</button>
        `;
        list.appendChild(row);
    });
}

async function addAmenityToChecklist() {
    const invId = document.getElementById("amenityInvPicker")?.value;
    const defaultQty = parseInt(document.getElementById("amenityDefaultQty")?.value) || 1;
    const inv = allInventoryItems.find((i) => i.id === invId);
    if (!inv) return showToast("Please pick an item from Live Inventory.");

    const updated = [
        ...amenityChecklistItems,
        {
            inventoryId: inv.id,
            name: inv.name,
            defaultQty: Math.max(1, defaultQty),
            unit: inv.unit || "pcs"
        }
    ];

    try {
        await db.collection("settings").doc("amenity_checklist").set({ items: updated }, { merge: true });
        showToast(`Added "${inv.name}" to checklist.`);
    } catch (err) {
        console.error("Error adding checklist item:", err);
        showToast("Failed to save checklist.");
    }
}

async function removeAmenityFromChecklist(idx) {
    const updated = amenityChecklistItems.filter((_, i) => i !== idx);
    try {
        await db.collection("settings").doc("amenity_checklist").set({ items: updated }, { merge: true });
        showToast("Removed from checklist.");
    } catch (err) {
        console.error("Error removing checklist item:", err);
        showToast("Failed to update checklist.");
    }
}