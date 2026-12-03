// --- SALES & EXPENSES TAB SWITCHER ---
function switchSalesTab(tabName) {
    const salesCard = document.getElementById("salesCard");
    const expensesCard = document.getElementById("expensesCard");
    const btnSales = document.getElementById("tabSales");
    const btnExpenses = document.getElementById("tabExpenses");

    if (tabName === 'sales') {
        salesCard.classList.remove("hidden");
        expensesCard.classList.add("hidden");
        btnSales.style.backgroundColor = "#557a46";
        btnSales.style.color = "white";
        btnExpenses.style.backgroundColor = "#e0e5e0";
        btnExpenses.style.color = "#333";
    } else {
        salesCard.classList.add("hidden");
        expensesCard.classList.remove("hidden");
        btnExpenses.style.backgroundColor = "#8c5d3a"; 
        btnExpenses.style.color = "white";
        btnSales.style.backgroundColor = "#e0e5e0";
        btnSales.style.color = "#333";
    }
}

// --- SALES, EXPENSES & NET PROFIT LOGIC WITH PAGINATION ---
let unsubSales = null; let unsubExpenses = null;
let currentSalesPage = 1; const salesPerPage = 10;
let currentExpPage = 1; const expPerPage = 10;

function filterSales() {
    if(unsubSales) unsubSales(); if(unsubExpenses) unsubExpenses();
    const dateStr = document.getElementById("dateFilter").value;
    
    let query = db.collection("sales");
    if (dateStr) {
        const start = new Date(dateStr); start.setHours(0,0,0,0); const end = new Date(dateStr); end.setHours(23,59,59,999);
        query = query.where("timestamp", ">=", start).where("timestamp", "<=", end);
    } else { query = query.where("archived", "==", false); }

    unsubSales = query.onSnapshot((snapshot) => {
        let totalRev = 0, totalCost = 0; currentSalesData = [];
        snapshot.forEach(doc => currentSalesData.push({ id: doc.id, ...doc.data() }));
        currentSalesData.sort((a, b) => (b.timestamp?.seconds || 0) - (a.timestamp?.seconds || 0));

        currentSalesData.forEach((sale) => { 
            if(sale.status !== 'VOID') {
                totalRev += (sale.netAmount !== undefined ? sale.netAmount : sale.price) || 0; 
                totalCost += (sale.totalCost !== undefined ? sale.totalCost : sale.cost) || 0; 
            }
        });
        document.getElementById("metricRevenue").innerText = `₱${totalRev.toFixed(2)}`; 
        document.getElementById("metricCost").innerText = `₱${totalCost.toFixed(2)}`; 
        document.getElementById("metricProfit").innerText = `₱${(totalRev - totalCost).toFixed(2)}`;
        
        renderSalesPage(currentSalesPage); calculateNetProfit();
    });

    let expQuery = db.collection("expenses");
    if (dateStr) {
        const start = new Date(dateStr); start.setHours(0,0,0,0); const end = new Date(dateStr); end.setHours(23,59,59,999);
        expQuery = expQuery.where("timestamp", ">=", start).where("timestamp", "<=", end);
    } else { expQuery = expQuery.where("archived", "==", false); }

    unsubExpenses = expQuery.onSnapshot((snapshot) => {
        let totalExp = 0; currentExpensesData = [];
        snapshot.forEach(doc => currentExpensesData.push({ id: doc.id, ...doc.data() }));
        currentExpensesData.sort((a, b) => (b.timestamp?.seconds || 0) - (a.timestamp?.seconds || 0));

        currentExpensesData.forEach((exp) => { totalExp += exp.amount; });
        document.getElementById("metricExpenses").innerText = `₱${totalExp.toFixed(2)}`;
        
        renderExpensePage(currentExpPage); calculateNetProfit();
    });
}

// 1. RENDER SALES TABLE (UPDATED FOR TABS & TABLE LABELS)
function renderSalesPage(page) {
    const list = document.getElementById("salesList");
    const paginationDiv = document.getElementById("salesPagination");
    
    // NEW: Filter the data based on which tab is clicked
    let activeTabItems = currentSalesData.filter((sale) => {
        const isRoomSale = sale.itemName === "Room Folio Checkout" || (sale.tableNo && String(sale.tableNo).includes("Room"));
        return currentRevenueTab === 'room' ? isRoomSale : !isRoomSale;
    });

    let pageItems = [];

    if (page === 'ALL') {
        pageItems = activeTabItems;
        paginationDiv.style.display = 'none';
    } else {
        paginationDiv.style.display = 'flex';
        const totalPages = Math.ceil(activeTabItems.length / salesPerPage) || 1;
        if (page > totalPages) page = totalPages;
        if (page < 1) page = 1;
        currentSalesPage = page;

        const startIndex = (page - 1) * salesPerPage;
        pageItems = activeTabItems.slice(startIndex, startIndex + salesPerPage);

        paginationDiv.innerHTML = `
            <button class="page-btn" onclick="renderSalesPage(${page - 1})" ${page === 1 ? 'disabled' : ''}>◄ Prev</button>
            <span class="page-info">Page ${page} of ${totalPages}</span>
            <button class="page-btn" onclick="renderSalesPage(${page + 1})" ${page === totalPages ? 'disabled' : ''}>Next ►</button>
        `;
    }

    list.innerHTML = ""; 
    pageItems.forEach((sale) => {
        let time = "Just now"; if (sale.timestamp) time = sale.timestamp.toDate().toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
        
        const gross = sale.grossAmount !== undefined ? sale.grossAmount : (sale.price || 0);
        const net = sale.netAmount !== undefined ? sale.netAmount : (sale.price || 0);
        const method = sale.paymentMethod || "Cash";
        const invNo = sale.invoiceNo || "Old Record";
        let isVoid = sale.status === 'VOID';
        
        let trStyle = isVoid ? "text-decoration: line-through; color: #888;" : "";
        
        // NEW: Fix the "Table Room" labeling bug
        let displayLocation = sale.tableNo || "N/A";
        if (String(displayLocation).includes("Room")) {
            displayLocation = displayLocation; // Leave as "Room Family Room 2"
        } else if (displayLocation !== "N/A") {
            displayLocation = "Table " + displayLocation; // Add "Table " for POS orders
        }
        
        let actionBtn = isVoid 
            ? `<span style="color:#bd4b4b; font-weight:bold; display:block; margin-bottom:5px;">VOIDED</span>` 
            : `<button class="delete-btn" style="width:100%; margin-bottom:5px;" onclick="voidSale('${sale.id}')">Void</button>`;
            
        let reprintBtn = `<button class="save-btn" style="width:100%; background:#8c5d3a; padding: 6px 10px; font-size: 12px;" onclick="reprintReceipt('${sale.id}')">🖨️ Reprint</button>`;

        const safeInvNo = String(invNo).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const safeLocation = String(displayLocation).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const safeMethod = String(method).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

        list.innerHTML += `<tr style="${trStyle}">
            <td>${time}<br><small style="color:#8c5d3a; font-weight:bold;">${safeInvNo}</small></td>
            <td>${safeLocation}</td>
            <td><span class="badge-method method-${safeMethod}">${safeMethod}</span></td>
            <td>₱${gross.toFixed(2)}</td>
            <td style="color:#557a46; font-weight:bold;">₱${net.toFixed(2)}</td>
            <td class="no-print" style="width:80px;">${actionBtn}${reprintBtn}</td>
        </tr>`;
    });
}

// 2. RENDER EXPENSE TABLE
function renderExpensePage(page) {
    const list = document.getElementById("expenseList");
    const paginationDiv = document.getElementById("expensePagination");
    let pageItems = [];

    if (page === 'ALL') {
        pageItems = currentExpensesData;
        paginationDiv.style.display = 'none';
    } else {
        paginationDiv.style.display = 'flex';
        const totalPages = Math.ceil(currentExpensesData.length / expPerPage) || 1;
        if (page > totalPages) page = totalPages;
        if (page < 1) page = 1;
        currentExpPage = page;

        const startIndex = (page - 1) * expPerPage;
        pageItems = currentExpensesData.slice(startIndex, startIndex + expPerPage);

        paginationDiv.innerHTML = `
            <button class="page-btn" onclick="renderExpensePage(${page - 1})" ${page === 1 ? 'disabled' : ''}>◄ Prev</button>
            <span class="page-info">Page ${page} of ${totalPages}</span>
            <button class="page-btn" onclick="renderExpensePage(${page + 1})" ${page === totalPages ? 'disabled' : ''}>Next ►</button>
        `;
    }

    list.innerHTML = ""; 
    pageItems.forEach((exp) => {
        let time = "Just now"; if (exp.timestamp) time = exp.timestamp.toDate().toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
        const safeExpName = String(exp.name || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        list.innerHTML += `<tr><td>${time}</td><td>${safeExpName}</td><td>₱${exp.amount.toFixed(2)}</td><td class="no-print"><button class="delete-btn" onclick="deleteExpense('${exp.id}')">✕</button></td></tr>`;
    });
}

function printSales() { 
    const expensesCard = document.getElementById("expensesCard");
    const salesCard = document.getElementById("salesCard");
    
    // Save current visibility state
    const isExpensesHidden = expensesCard ? expensesCard.classList.contains("hidden") : true;
    const isSalesHidden = salesCard ? salesCard.classList.contains("hidden") : true;

    // Show cards temporarily for printing
    if (expensesCard) expensesCard.classList.remove("hidden");
    if (salesCard) salesCard.classList.remove("hidden");

    // --- NEW: DUAL-TABLE PRINT LOGIC ---
    const list = document.getElementById("salesList");
    const paginationDiv = document.getElementById("salesPagination");
    if (paginationDiv) paginationDiv.style.display = 'none';

    // Separate the data mathematically
    const posItems = currentSalesData.filter(sale => !(sale.itemName === "Room Folio Checkout" || (sale.tableNo && String(sale.tableNo).includes("Room"))));
    const roomItems = currentSalesData.filter(sale => sale.itemName === "Room Folio Checkout" || (sale.tableNo && String(sale.tableNo).includes("Room")));

    // Helper to generate sectioned rows
    const generatePrintRows = (items, title) => {
        if (items.length === 0) return "";
        
        // The dark green separator bar
        let html = `<tr class="print-only" style="background-color: #174202 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; color: white !important;"><td colspan="6" style="padding: 10px; font-weight: bold; font-size: 14px; text-transform: uppercase;">${title}</td></tr>`;
        
        items.forEach(sale => {
            let time = sale.timestamp ? sale.timestamp.toDate().toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'}) : "Just now";
            const gross = sale.grossAmount !== undefined ? sale.grossAmount : (sale.price || 0);
            const net = sale.netAmount !== undefined ? sale.netAmount : (sale.price || 0);
            const method = sale.paymentMethod || "Cash";
            const invNo = sale.invoiceNo || "Old Record";
            let isVoid = sale.status === 'VOID';
            
            let trStyle = isVoid ? "text-decoration: line-through; color: #888;" : "";
            let displayLocation = sale.tableNo || "N/A";
            if (!String(displayLocation).includes("Room") && displayLocation !== "N/A") {
                displayLocation = "Table " + displayLocation; 
            }
            
            html += `<tr style="${trStyle}">
                <td>${time}<br><small style="color:#8c5d3a; font-weight:bold;">${invNo}</small></td>
                <td>${displayLocation}</td>
                <td><strong>${method}</strong></td>
                <td>₱${gross.toFixed(2)}</td>
                <td style="color:#557a46; font-weight:bold;">₱${net.toFixed(2)}</td>
                <td class="no-print"></td>
            </tr>`;
        });
        return html;
    };

    // Inject the separated lists into the table
    list.innerHTML = "";
    list.innerHTML += generatePrintRows(posItems, "Restaurant / POS Sales");
    list.innerHTML += generatePrintRows(roomItems, "Front Desk & Room Accommodations");

    renderExpensePage('ALL');
    // ------------------------------------

    document.body.classList.add("print-sales"); 
    
    // Give the browser a split second to paint the new UI before snapping the PDF
    setTimeout(() => {
        window.print();
        
        // Cleanup & Restore
        document.body.classList.remove("print-sales"); 
        if (isExpensesHidden && expensesCard) expensesCard.classList.add("hidden");
        if (isSalesHidden && salesCard) salesCard.classList.add("hidden");
        
        // Restore standard dashboard view to whatever tab you were previously looking at
        renderSalesPage(currentSalesPage); 
        renderExpensePage(currentExpPage);
    }, 300);
}

function calculateNetProfit() {
    const grossStr = document.getElementById("metricProfit").innerText.replace("₱", "");
    const expStr = document.getElementById("metricExpenses").innerText.replace("₱", "");
    const gross = parseFloat(grossStr) || 0; const exp = parseFloat(expStr) || 0; const net = gross - exp;
    const netEl = document.getElementById("metricNet"); netEl.innerText = `₱${net.toFixed(2)}`;
    netEl.style.color = net >= 0 ? "#557a46" : "#bd4b4b"; 
}

function addExpense() {
    const rawName = document.getElementById("expName").value.trim();
    const name = typeof sanitizeHTML === "function" ? sanitizeHTML(rawName) : rawName.replace(/[<>]/g, "");
    const amt = parseFloat(document.getElementById("expAmount").value);
    if (name && !isNaN(amt) && amt > 0) {
        db.collection("expenses").add({
            name: name,
            amount: amt,
            archived: false,
            timestamp: new Date()
        }).then(() => {
            document.getElementById("expName").value = "";
            document.getElementById("expAmount").value = "";
            showToast("Expense logged.");
        });
    }
}

async function deleteExpense(id) {
    if (await hilomConfirm("Delete this expense record?")) {
        try {
            const expDoc = await db.collection("expenses").doc(id).get();
            const expData = expDoc.exists ? expDoc.data() : {};
            await db.collection("expenses").doc(id).delete();
            if (typeof window.recordAuditEvent === "function") {
                window.recordAuditEvent({
                    category: "TRANSACTION",
                    action: "DELETE_EXPENSE",
                    tableNo: "Expenses",
                    amount: Number(expData.amount) || 0,
                    details: `Deleted expense: ${expData.name || id} (₱${(Number(expData.amount) || 0).toFixed(2)})`
                });
            }
            showToast("Expense deleted and logged.");
        } catch (err) {
            console.error(err);
            showToast("Error deleting expense.");
        }
    }
}

// BIR AUDIT-SAFE VOID LOGIC (NOW PIN PROTECTED)
async function voidSale(saleId) {
    // 1. Trigger the visual PIN pad and wait for authorization
    const isAuthorized = await requestAdminPin();
    if (!isAuthorized) return showToast("Void cancelled.");

    // 2. If authorized, proceed with the void
    try {
        const saleDoc = await db.collection("sales").doc(saleId).get(); 
        if (!saleDoc.exists) return;
        
        const saleData = saleDoc.data();
        if(saleData.status === 'VOID') return showToast("Already voided.");

        let restoreTotals = {};
        if (saleData.items) {
            for (let [itemName, itemData] of Object.entries(saleData.items)) {
                if (itemData.rawDeductions) {
                    for (let ing of itemData.rawDeductions) {
                        if(!restoreTotals[ing.name]) restoreTotals[ing.name] = 0;
                        restoreTotals[ing.name] += ing.qty;
                    }
                }
            }
        }
        
        const promises = Object.keys(restoreTotals).map(name => db.collection("inventory").where("name", "==", name).get());
        const snapshots = await Promise.all(promises);
        
        const batch = db.batch();
        snapshots.forEach(snap => {
            if(!snap.empty) {
                const doc = snap.docs[0]; const name = doc.data().name;
                batch.update(doc.ref, { quantity: firebase.firestore.FieldValue.increment(restoreTotals[name]) });
            }
        });
        
        batch.update(db.collection("sales").doc(saleId), { status: 'VOID', voidedAt: new Date() });

        const voidAmt = (saleData.netAmount !== undefined ? saleData.netAmount : saleData.price) || 0;
        const invLabel = saleData.invoiceNo || saleId;
        const itemSummary = saleData.items
            ? Object.entries(saleData.items).map(([n, d]) => `${d.qty}x ${n}`).join(", ")
            : (saleData.itemName || "Sale items");
        const actorName = typeof window.getAuditActor === "function" ? window.getAuditActor() : "Staff";
        const authorizerName = window.lastPinAuthorizer || "Manager PIN";

        batch.set(db.collection("audit_logs").doc(), {
            category: "TRANSACTION",
            action: "VOID_SALE",
            tableNo: `${invLabel} (${saleData.tableNo || "N/A"})`,
            amount: Number(voidAmt) || 0,
            performedBy: actorName,
            authorizedBy: authorizerName,
            timestamp: firebase.firestore.FieldValue.serverTimestamp(),
            details: `Voided paid invoice ${invLabel} [${saleData.paymentMethod || "Cash"}]: ${itemSummary}. Inventory restored.`
        });

        await batch.commit(); 
        showToast("Transaction voided and recorded in Audit Logs.");
    } catch (error) { 
        showToast("Error voiding order."); 
        console.error(error); 
    }
}

async function reprintReceipt(saleId) {
    try {
        const saleDoc = await db.collection("sales").doc(saleId).get();
        if (!saleDoc.exists) return showToast("Receipt not found.");
        const s = saleDoc.data();

        document.getElementById("receiptHeaderTitle").innerText = "SALES INVOICE (REPRINT)";
        document.getElementById("receiptInvoiceNo").innerText = s.invoiceNo || "Old Record";
        document.getElementById("receiptTableNo").innerText = `Table ${s.tableNo || "N/A"}`;
        document.getElementById("receiptTime").innerText = s.timestamp ? s.timestamp.toDate().toLocaleString() : new Date().toLocaleString();

        if(s.buyerDetails && (s.buyerDetails.name || s.buyerDetails.tin || s.buyerDetails.address)) {
            document.getElementById("receiptBuyerInfo").classList.remove("hidden");
            document.getElementById("receiptBuyerName").innerText = s.buyerDetails.name || "-";
            document.getElementById("receiptBuyerTin").innerText = s.buyerDetails.tin || "-";
            document.getElementById("receiptBuyerAddress").innerText = s.buyerDetails.address || "-";
        } else { document.getElementById("receiptBuyerInfo").classList.add("hidden"); }

        const receiptItems = document.getElementById("receiptItems"); receiptItems.innerHTML = "";
        
        // --- FIX 1: Safely handle missing price on Room Checkouts ---
        if (s.items) {
            for (let [itemName, itemData] of Object.entries(s.items)) {
                let itemPrice = (itemData.basePrice || 0) * (itemData.qty || 1);
                receiptItems.innerHTML += `<div class="receipt-item"><span>${itemData.qty}x ${itemName}</span><span>₱${itemPrice.toFixed(2)}</span></div>`;
            }
        } else if (s.itemName) {
            // Checks for 'price' first, falls back to 'grossAmount' for room folios
            let singlePrice = s.price !== undefined ? s.price : (s.grossAmount || 0);
            const safeItemName = String(s.itemName).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
            receiptItems.innerHTML += `<div class="receipt-item"><span>1x ${safeItemName}</span><span>₱${singlePrice.toFixed(2)}</span></div>`;
        }

        const gross = s.grossAmount !== undefined ? s.grossAmount : (s.price || 0);
        const net = s.netAmount !== undefined ? s.netAmount : (s.price || 0);

        document.getElementById("receiptSubtotal").innerText = `₱${gross.toFixed(2)}`;
        if ((s.discountAmount || 0) > 0) {
            document.getElementById("receiptDiscountRow").classList.remove("hidden");
            document.getElementById("receiptDiscountAmount").innerText = `-₱${s.discountAmount.toFixed(2)}`;
        } else { document.getElementById("receiptDiscountRow").classList.add("hidden"); }

        document.getElementById("receiptFinalTotal").innerText = `₱${net.toFixed(2)}`;
        document.getElementById("receiptPayMethod").innerText = s.paymentMethod || "Cash";

        const tenderedRow = document.getElementById("receiptTenderedRow");
        const changeRow = document.getElementById("receiptChangeRow");
        
        // --- FIX 2: Safely handle missing changeDue on older records ---
        if (s.paymentMethod === "Cash" && s.cashTendered !== undefined) {
            tenderedRow.classList.remove("hidden"); changeRow.classList.remove("hidden");
            tenderedRow.style.display = "flex"; changeRow.style.display = "flex";
            
            let safeChange = s.changeDue !== undefined ? s.changeDue : (s.cashTendered - net);
            if (safeChange < 0) safeChange = 0;
            
            document.getElementById("receiptTenderedAmount").innerText = `₱${(s.cashTendered).toFixed(2)}`;
            document.getElementById("receiptChangeAmount").innerText = `₱${safeChange.toFixed(2)}`;
        } else {
            tenderedRow.classList.add("hidden"); changeRow.classList.add("hidden");
            tenderedRow.style.display = "none"; changeRow.style.display = "none";
        }

        // VAT Recalculation for Reprint
        let isSenior = (s.discountAmount > 0 && s.seniorDetails);
        let vatableSales = isSenior ? 0 : (gross / 1.12);
        let vatAmount = isSenior ? 0 : (gross - vatableSales);
        let vatExemptSales = isSenior ? (gross / 1.12) : 0;

        document.getElementById("receiptVatSales").innerText = `₱${vatableSales.toFixed(2)}`;
        document.getElementById("receiptVatAmount").innerText = `₱${vatAmount.toFixed(2)}`;
        document.getElementById("receiptVatExempt").innerText = `₱${vatExemptSales.toFixed(2)}`;

        if(s.seniorDetails) {
            document.getElementById("receiptSeniorInfo").classList.remove("hidden");
            document.getElementById("receiptScName").innerText = s.seniorDetails.name || "";
            document.getElementById("receiptScId").innerText = s.seniorDetails.id || "";
        } else { document.getElementById("receiptSeniorInfo").classList.add("hidden"); }

        document.getElementById("receiptPaymentSection").classList.remove("hidden");
        document.getElementById("receiptPaymentSection").style.display = "block";

        if (typeof window.recordAuditEvent === "function") {
            window.recordAuditEvent({
                category: "TRANSACTION",
                action: "REPRINT_RECEIPT",
                tableNo: `${s.invoiceNo || saleId} (${s.tableNo || "N/A"})`,
                amount: Number(net) || 0,
                details: `Reprinted invoice ${s.invoiceNo || saleId} (${s.paymentMethod || "Cash"}, Net ₱${(Number(net) || 0).toFixed(2)})`
            });
        }

        // Trigger the animation from pos-billing.js
        if(typeof showDigitalReceipt === "function") showDigitalReceipt('customerReceiptArea');
        
    } catch(e) { console.error(e); showToast("Error reprinting receipt."); }
}

// NEW: MID-SHIFT X-READING (WITH DRAWER FLOAT)
async function generateXReading() {
    let floatInput = await hilomPrompt("Enter starting cash float (₱) for this shift:", "1000");
    if (floatInput === null) return; // User cancelled
    let startingFloat = parseFloat(floatInput) || 0;

    try {
        const salesSnap = await db.collection("sales").where("archived", "==", false).get();
        let gross = 0, voids = 0, discounts = 0, net = 0, cashSales = 0;
        let begInv = null, endInv = null;
        
        salesSnap.forEach(doc => { 
            let s = doc.data();
            let safeInvoice = s.invoiceNo || "INV-000000";
            let invNumStr = safeInvoice.replace("INV-", "");
            
            if (safeInvoice !== "INV-000000") {
                if(!begInv || invNumStr < begInv) begInv = invNumStr;
                if(!endInv || invNumStr > endInv) endInv = invNumStr;
            }
            
            if (s.status === 'VOID') {
                voids += s.grossAmount || s.price || 0;
            } else {
                let sGross = s.grossAmount !== undefined ? s.grossAmount : (s.price || 0);
                let sNet = s.netAmount !== undefined ? s.netAmount : (s.price || 0);
                gross += sGross;
                discounts += s.discountAmount || 0;
                net += sNet;
                
                if (s.paymentMethod === 'Cash') {
                    cashSales += sNet;
                }
            }
        });

        let totalExp = 0;
        const expSnap = await db.collection("expenses").where("archived", "==", false).get();
        expSnap.forEach(doc => { totalExp += doc.data().amount || 0; });

        let expectedCash = startingFloat + cashSales - totalExp;

        document.getElementById("xReadTime").innerText = new Date().toLocaleString();
        document.getElementById("xBegInv").innerText = begInv ? `INV-${begInv}` : "-";
        document.getElementById("xEndInv").innerText = endInv ? `INV-${endInv}` : "-";
        document.getElementById("xGross").innerText = `₱${gross.toFixed(2)}`;
        document.getElementById("xVoids").innerText = `₱${voids.toFixed(2)}`;
        document.getElementById("xDiscounts").innerText = `₱${discounts.toFixed(2)}`;
        document.getElementById("xNet").innerText = `₱${net.toFixed(2)}`;
        
        document.getElementById("xFloat").innerText = `₱${startingFloat.toFixed(2)}`;
        document.getElementById("xCashSales").innerText = `₱${cashSales.toFixed(2)}`;
        document.getElementById("xExpenses").innerText = `₱${totalExp.toFixed(2)}`;
        document.getElementById("xExpectedCash").innerText = `₱${expectedCash.toFixed(2)}`;
        
        if(typeof showDigitalReceipt === "function") showDigitalReceipt('xReadingArea');
        showToast("X-Reading generated.");
    } catch(e) { showToast("Error generating X-Read."); console.error(e); }
}

// FORMAL Z-READING SHIFT CLOSE (WITH DRAWER FLOAT)
async function closeShift() {
    let floatInput = await hilomPrompt("Enter starting cash float (₱) for this shift:", "1000");
    if (floatInput === null) return; 
    let startingFloat = parseFloat(floatInput) || 0;

    if (!(await hilomConfirm("Generate Z-Reading and close shift? All active shift sales and expenses will be archived."))) return;
    try {
        const configRef = db.collection('config').doc('system');
        const configDoc = await configRef.get();
        let zCount = configDoc.exists ? (configDoc.data().zCount || 1) : 1;
        let currentGT = configDoc.exists ? (configDoc.data().grandTotal || 0) : 0;

        const salesSnap = await db.collection("sales").where("archived", "==", false).get();
        let gross = 0, voids = 0, discounts = 0, net = 0, cashSales = 0;
        let begInv = null, endInv = null;
        
        const batch = db.batch();
        salesSnap.forEach(doc => { 
            let s = doc.data();
            let safeInvoice = s.invoiceNo || "INV-000000";
            let invNumStr = safeInvoice.replace("INV-", "");
            
            if (safeInvoice !== "INV-000000") {
                if(!begInv || invNumStr < begInv) begInv = invNumStr;
                if(!endInv || invNumStr > endInv) endInv = invNumStr;
            }
            
            if (s.status === 'VOID') {
                voids += s.grossAmount || s.price || 0;
            } else {
                let sGross = s.grossAmount !== undefined ? s.grossAmount : (s.price || 0);
                let sNet = s.netAmount !== undefined ? s.netAmount : (s.price || 0);
                gross += sGross;
                discounts += s.discountAmount || 0;
                net += sNet;
                
                if (s.paymentMethod === 'Cash') {
                    cashSales += sNet;
                }
            }
            batch.update(doc.ref, { archived: true }); 
        });
        
        let totalExp = 0;
        const expSnap = await db.collection("expenses").where("archived", "==", false).get();
        expSnap.forEach(doc => { 
            totalExp += doc.data().amount || 0; 
            batch.update(doc.ref, { archived: true }); 
        });

        const invSnap = await db.collection("inventory").get();
        invSnap.forEach(doc => batch.update(doc.ref, { shiftStartQty: doc.data().quantity || 0 }));
        
        let expectedCash = startingFloat + cashSales - totalExp;

        const zReadRef = db.collection("z_readings").doc();
        batch.set(zReadRef, {
            zCount: zCount, begInvoice: begInv ? `INV-${begInv}` : "-", endInvoice: endInv ? `INV-${endInv}` : "-",
            grossSales: gross, voids: voids, discounts: discounts, netSales: net, nrcst: currentGT, timestamp: new Date()
        });

        batch.update(configRef, { zCount: zCount + 1 });

        const zActor = typeof window.getAuditActor === "function" ? window.getAuditActor() : "Manager";
        batch.set(db.collection("audit_logs").doc(), {
            category: "TRANSACTION",
            action: "Z_READING_CLOSE",
            tableNo: `Z-${String(zCount).padStart(4, '0')}`,
            amount: Number(net) || 0,
            performedBy: zActor,
            authorizedBy: window.lastPinAuthorizer || zActor,
            timestamp: firebase.firestore.FieldValue.serverTimestamp(),
            details: `Closed shift Z-${String(zCount).padStart(4, '0')} (${begInv ? "INV-" + begInv : "-"} to ${endInv ? "INV-" + endInv : "-"}). Gross: ₱${gross.toFixed(2)}, Voids: ₱${voids.toFixed(2)}, Discounts: ₱${discounts.toFixed(2)}, Net: ₱${net.toFixed(2)}, Expected Drawer: ₱${expectedCash.toFixed(2)}.`
        });

        await batch.commit();

        document.getElementById("zReadTime").innerText = new Date().toLocaleString();
        document.getElementById("zCounterDisplay").innerText = String(zCount).padStart(4, '0');
        document.getElementById("zBegInv").innerText = begInv ? `INV-${begInv}` : "-";
        document.getElementById("zEndInv").innerText = endInv ? `INV-${endInv}` : "-";
        document.getElementById("zGross").innerText = `₱${gross.toFixed(2)}`;
        document.getElementById("zVoids").innerText = `₱${voids.toFixed(2)}`;
        document.getElementById("zDiscounts").innerText = `₱${discounts.toFixed(2)}`;
        document.getElementById("zNet").innerText = `₱${net.toFixed(2)}`;
        document.getElementById("zNewTotal").innerText = `₱${currentGT.toFixed(2)}`;
        
        document.getElementById("zFloat").innerText = `₱${startingFloat.toFixed(2)}`;
        document.getElementById("zCashSales").innerText = `₱${cashSales.toFixed(2)}`;
        document.getElementById("zExpenses").innerText = `₱${totalExp.toFixed(2)}`;
        document.getElementById("zExpectedCash").innerText = `₱${expectedCash.toFixed(2)}`;
        
        if(typeof showDigitalReceipt === "function") showDigitalReceipt('zReadingArea'); 
        showToast("Shift Closed and Z-Read Saved successfully.");
    } catch(e) { showToast("Error closing shift."); console.error(e); }
}

function exportCSV() {
    let csv = "Type,Date,Time,Invoice/Desc,Method,Gross,Discount,Net Revenue,Expense\n";
    currentSalesData.forEach(s => {
        let d = s.timestamp ? s.timestamp.toDate() : new Date();
        let invNo = s.invoiceNo || "Old Record";
        let grossAmt = s.grossAmount !== undefined ? s.grossAmount : (s.price || 0);
        let netAmt = s.netAmount !== undefined ? s.netAmount : (s.price || 0);
        csv += `Sale,${d.toLocaleDateString()},${d.toLocaleTimeString()},"${invNo} (Table ${s.tableNo || 'N/A'})",${s.paymentMethod || 'Cash'},${grossAmt},${s.discountAmount || 0},${s.status === 'VOID' ? 0 : netAmt},0\n`;
    });
    currentExpensesData.forEach(e => {
        let d = e.timestamp ? e.timestamp.toDate() : new Date();
        csv += `Expense,${d.toLocaleDateString()},${d.toLocaleTimeString()},"${e.name}",-,0,0,0,${e.amount}\n`;
    });
    const link = document.createElement("a"); link.setAttribute("href", encodeURI("data:text/csv;charset=utf-8," + csv));
    link.setAttribute("download", `HILOM_Report_${new Date().toLocaleDateString().replace(/\//g, '-')}.csv`);
    document.body.appendChild(link); link.click(); document.body.removeChild(link);
}

// NEW: BIR ELECTRONIC JOURNAL EXPORT (.txt format)
function exportEJournal() {
    if (currentSalesData.length === 0) return showToast("No sales data to export for this date.");
    
    let txt = "=================================================\n";
    txt += "          HILOM POS - ELECTRONIC JOURNAL         \n";
    txt += "=================================================\n\n";

    let sortedSales = [...currentSalesData].sort((a, b) => (a.timestamp?.seconds || 0) - (b.timestamp?.seconds || 0));

    sortedSales.forEach(s => {
        let d = s.timestamp ? s.timestamp.toDate() : new Date();
        let isVoid = s.status === 'VOID';
        let gross = s.grossAmount !== undefined ? s.grossAmount : (s.price || 0);
        let discount = s.discountAmount || 0;
        let net = s.netAmount !== undefined ? s.netAmount : (s.price || 0);
        
        txt += "HILOM POS\n";
        txt += "SALES INVOICE\n";
        txt += `Invoice No: ${s.invoiceNo || "Old Record"}\n`;
        txt += `Table No: ${s.tableNo || "N/A"}\n`;
        txt += `Date/Time: ${d.toLocaleString()}\n`;
        
        if (isVoid) txt += "\n*** VOIDED TRANSACTION ***\n";
        
        txt += "-------------------------------------------------\n";
        
        if (s.buyerDetails) {
            txt += `Buyer: ${s.buyerDetails.name || "-"}\n`;
            txt += `TIN: ${s.buyerDetails.tin || "-"}\n`;
            txt += `Address: ${s.buyerDetails.address || "-"}\n`;
            txt += "-------------------------------------------------\n";
        }

        if (s.items) {
            for (let [itemName, itemData] of Object.entries(s.items)) {
                let itemTotal = itemData.basePrice * itemData.qty;
                txt += `${itemData.qty}x ${itemName.padEnd(25)} PHP ${itemTotal.toFixed(2)}\n`;
            }
        } else if (s.itemName) {
            txt += `1x ${s.itemName.padEnd(25)} PHP ${gross.toFixed(2)}\n`;
        }

        txt += "-------------------------------------------------\n";
        txt += `Gross Amount:                     PHP ${gross.toFixed(2)}\n`;
        txt += `Discount:                         PHP ${discount.toFixed(2)}\n`;
        txt += `NET DUE:                          PHP ${net.toFixed(2)}\n`;
        txt += "-------------------------------------------------\n";
        txt += `Method: ${s.paymentMethod || "Cash"}\n`;
        txt += "-------------------------------------------------\n";
        
        txt += "Developer: Marvin R. Arreglado\n";
        txt += "Address: Talisay City, Negros Occidental\n";
        txt += "TIN: 428-898-119-000\n";
        txt += "Accreditation No: (Pending)\n";
        txt += "PTU No: (Pending)\n";
        txt += "MIN: MIN-xxxxxx | SN: SN-xxxxxx\n";
        txt += "THIS INVOICE/RECEIPT SHALL BE VALID FOR FIVE(5) YEARS FROM THE DATE OF THE PERMIT TO USE\n";
        txt += "=================================================\n\n";
    });

    const blob = new Blob([txt], { type: "text/plain;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `EJournal_${new Date().toLocaleDateString().replace(/\//g, '-')}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

let currentRevenueTab = 'pos'; // Keeps track of which tab is active

function switchRevenueTab(tabType) {
    currentRevenueTab = tabType;
    
    const btnPos = document.getElementById("btnPosSales");
    const btnRoom = document.getElementById("btnRoomSales");

    if (tabType === 'pos') {
        if(btnPos) { btnPos.style.background = "#557a46"; btnPos.style.color = "white"; }
        if(btnRoom) { btnRoom.style.background = "#ddd"; btnRoom.style.color = "#333"; }
    } else {
        if(btnRoom) { btnRoom.style.background = "#557a46"; btnRoom.style.color = "white"; }
        if(btnPos) { btnPos.style.background = "#ddd"; btnPos.style.color = "#333"; }
    }
    
    // Refresh the table to show the correct data
    renderSalesPage(1); 
}

// --- EXPORT IMMUTABLE AUDIT LOGS (BIR COMPLIANT) ---
async function exportAuditLogs() {
    try {
        // Fetch logs ordered by oldest to newest
        const snapshot = await db.collection("audit_logs").orderBy("timestamp", "asc").get();
        
        if (snapshot.empty) {
            alert("No audit logs found.");
            return;
        }

        // Set up the CSV headers
        let csvContent = "Timestamp,Category,Action,Ref/Table,Amount,Performed By,Authorized By,Details\n";

        snapshot.forEach(doc => {
            const data = doc.data();
            const isLegacyLogin = !data.action && (data.ipAddress || data.email);
            const time = data.timestamp ? data.timestamp.toDate().toLocaleString() : "N/A";

            const catVal = data.category || (isLegacyLogin ? "LOGIN" : "TRANSACTION");
            const actionVal = data.action || (isLegacyLogin ? "USER_LOGIN" : "SYSTEM_EVENT");
            const tableVal = data.tableNo || (isLegacyLogin ? "System Login" : "N/A");
            const performedVal = data.performedBy || (data.name ? `${data.name} (${data.role || "Staff"})` : "System");
            const authVal = data.authorizedBy || performedVal;
            const detailsVal = data.details || (isLegacyLogin ? `IP: ${data.ipAddress || "Unknown"} | ${data.location || "Unknown"} | ISP: ${data.isp || "Unknown"} (${data.networkType || "Unknown"})` : "");
            const amountStr = data.amount ? Number(data.amount).toFixed(2) : "0.00";

            const escCsv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
            csvContent += `${escCsv(time)},${escCsv(catVal)},${escCsv(actionVal)},${escCsv(tableVal)},${escCsv(amountStr)},${escCsv(performedVal)},${escCsv(authVal)},${escCsv(detailsVal)}\n`;
        });

        // Trigger the automatic download
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement("a");
        const url = URL.createObjectURL(blob);
        
        link.setAttribute("href", url);
        // Names the file automatically with today's date (e.g., Audit_Logs_2026-10-10.csv)
        const dateString = new Date().toISOString().split('T')[0];
        link.setAttribute("download", `Audit_Logs_${dateString}.csv`);
        
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

    } catch (error) {
        console.error("Error exporting audit logs:", error);
        alert("Network error: Failed to export audit logs.");
    }
}