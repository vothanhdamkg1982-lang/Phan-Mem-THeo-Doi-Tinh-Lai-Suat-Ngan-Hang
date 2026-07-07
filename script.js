/* =========================================================
   VIETINVEST LOAN CALCULATOR — SCRIPT.JS
   Toàn bộ logic tính toán, hiển thị, xuất file, lưu trữ.
   ========================================================= */

'use strict';

/* ---------------------------------------------------------
   1. HẰNG SỐ & BIẾN TRẠNG THÁI TOÀN CỤC
--------------------------------------------------------- */
const CURRENCY_LABEL = { VND: 'VNĐ', USD: 'USD', EUR: 'EUR' };
const METHOD_LABEL = {
  'declining': 'Dư nợ giảm dần',
  'annuity': 'Trả góp đều (Annuity)',
  'interest-first': 'Trả lãi hàng tháng, gốc cuối kỳ',
  'interest-only': 'Chỉ tính tiền lãi'
};

let state = {
  schedule: [],        // mảng lịch trả nợ đầy đủ
  filteredSchedule: [], // sau khi tìm kiếm
  currentPage: 1,
  pageSize: 12,
  sortKey: 'stt',
  sortDir: 'asc',
  chartType: 'bar',
  chartInstance: null,
  lastInput: null,      // lưu input lần tính gần nhất (để export)
  lastResult: null
};

/* ---------------------------------------------------------
   2. TIỆN ÍCH CHUNG: ĐỊNH DẠNG SỐ, TOAST, MODAL, PROGRESS
--------------------------------------------------------- */

// Định dạng số theo kiểu VN: 500.000.000
function formatNumber(num) {
  if (isNaN(num)) return '0';
  return Math.round(num).toLocaleString('vi-VN');
}

// Định dạng tiền tệ đầy đủ kèm đơn vị
function formatCurrency(num, currency) {
  return formatNumber(num) + ' ' + (CURRENCY_LABEL[currency] || currency);
}

// Bỏ toàn bộ ký tự không phải số từ chuỗi có định dạng "500.000.000"
function parseFormattedNumber(str) {
  if (typeof str !== 'string') return NaN;
  const cleaned = str.replace(/[^\d]/g, '');
  return cleaned === '' ? NaN : parseInt(cleaned, 10);
}

// Parse số thập phân kiểu "8.5" hoặc "8,5"
function parseDecimal(str) {
  if (typeof str !== 'string') return NaN;
  const cleaned = str.replace(/[^\d.,]/g, '').replace(',', '.');
  return cleaned === '' ? NaN : parseFloat(cleaned);
}

// Định dạng ngày dd/mm/yyyy
function formatDate(d) {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

// Toast thông báo
function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  const icon = type === 'success' ? 'fa-circle-check' : type === 'error' ? 'fa-circle-exclamation' : 'fa-circle-info';
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<i class="fa-solid ${icon}"></i><span>${message}</span>`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('out');
    setTimeout(() => toast.remove(), 300);
  }, 3200);
}

// Modal xác nhận (trả về Promise<boolean>)
function confirmModal(title, message) {
  return new Promise((resolve) => {
    const overlay = document.getElementById('confirmModal');
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalMessage').textContent = message;
    overlay.classList.remove('hidden');

    const cleanup = (result) => {
      overlay.classList.add('hidden');
      btnConfirm.removeEventListener('click', onConfirm);
      btnCancel.removeEventListener('click', onCancel);
      resolve(result);
    };
    const btnConfirm = document.getElementById('modalConfirm');
    const btnCancel = document.getElementById('modalCancel');
    const onConfirm = () => cleanup(true);
    const onCancel = () => cleanup(false);
    btnConfirm.addEventListener('click', onConfirm);
    btnCancel.addEventListener('click', onCancel);
  });
}

// Thanh tiến trình khi tính toán
function showProgress() {
  const bar = document.getElementById('progressBar');
  const fill = document.getElementById('progressFill');
  bar.classList.remove('hidden');
  fill.style.width = '0%';
  requestAnimationFrame(() => { fill.style.width = '70%'; });
  return new Promise((resolve) => {
    setTimeout(() => {
      fill.style.width = '100%';
      setTimeout(() => { bar.classList.add('hidden'); resolve(); }, 200);
    }, 350);
  });
}

/* ---------------------------------------------------------
   3. ĐỊNH DẠNG NHẬP LIỆU TỰ ĐỘNG (dấu phân cách hàng nghìn)
--------------------------------------------------------- */
function attachThousandFormatter(input) {
  input.addEventListener('input', () => {
    const cursorFromEnd = input.value.length - input.selectionStart;
    const raw = parseFormattedNumber(input.value);
    if (isNaN(raw)) {
      input.value = '';
      return;
    }
    input.value = formatNumber(raw);
    const newPos = Math.max(0, input.value.length - cursorFromEnd);
    input.setSelectionRange(newPos, newPos);
  });
}

/* ---------------------------------------------------------
   4. VALIDATION
--------------------------------------------------------- */
function setFieldError(id, message) {
  const errEl = document.getElementById('err-' + id);
  const inputEl = document.getElementById(id);
  if (errEl) errEl.textContent = message || '';
  if (inputEl) inputEl.classList.toggle('invalid', !!message);
}

function validateForm() {
  let valid = true;

  const loanAmount = parseFormattedNumber(document.getElementById('loanAmount').value);
  if (isNaN(loanAmount) || loanAmount <= 0) {
    setFieldError('loanAmount', 'Vui lòng nhập số tiền vay hợp lệ (lớn hơn 0).');
    valid = false;
  } else {
    setFieldError('loanAmount', '');
  }

  const rate = parseDecimal(document.getElementById('interestRate').value);
  if (isNaN(rate) || rate <= 0 || rate > 100) {
    setFieldError('interestRate', 'Vui lòng nhập lãi suất hợp lệ (0 - 100).');
    valid = false;
  } else {
    setFieldError('interestRate', '');
  }

  const term = parseInt(document.getElementById('loanTerm').value, 10);
  if (isNaN(term) || term <= 0) {
    setFieldError('loanTerm', 'Vui lòng nhập thời hạn vay hợp lệ.');
    valid = false;
  } else {
    setFieldError('loanTerm', '');
  }

  const disbursement = document.getElementById('disbursementDate').value;
  if (!disbursement) {
    setFieldError('disbursementDate', 'Vui lòng chọn ngày giải ngân.');
    valid = false;
  } else {
    setFieldError('disbursementDate', '');
  }

  return valid;
}

/* ---------------------------------------------------------
   5. LẤY DỮ LIỆU TỪ FORM
--------------------------------------------------------- */
function readFormInput() {
  const loanAmount = parseFormattedNumber(document.getElementById('loanAmount').value);
  const currency = document.getElementById('currency').value;
  const rateInput = parseDecimal(document.getElementById('interestRate').value);
  const rateUnit = document.getElementById('rateUnit').value; // 'year' | 'month'
  const termInput = parseInt(document.getElementById('loanTerm').value, 10);
  const termUnit = document.getElementById('termUnit').value; // 'month' | 'year'
  const disbursementDate = new Date(document.getElementById('disbursementDate').value);
  const paymentDay = document.getElementById('paymentDay').value;
  const method = document.querySelector('input[name="method"]:checked').value;
  const rateType = document.querySelector('.seg-btn.active').dataset.rateType;
  const margin = parseDecimal(document.getElementById('margin').value) || 0;
  const adjustPeriod = parseInt(document.getElementById('adjustPeriod').value, 10) || 12;

  const feeInsurance = parseFormattedNumber(document.getElementById('feeInsurance').value) || 0;
  const feePrepay = parseDecimal(document.getElementById('feePrepay').value) || 0;
  const feeApplication = parseFormattedNumber(document.getElementById('feeApplication').value) || 0;
  const feeManagement = parseFormattedNumber(document.getElementById('feeManagement').value) || 0;
  const feeNotary = parseFormattedNumber(document.getElementById('feeNotary').value) || 0;
  const feeCollection = parseFormattedNumber(document.getElementById('feeCollection').value) || 0;

  // Quy đổi thời hạn ra số tháng
  const termMonths = termUnit === 'year' ? termInput * 12 : termInput;

  // Quy đổi lãi suất: luôn tính ra lãi suất %/năm VÀ %/tháng để dùng linh hoạt
  const annualRatePercent = rateUnit === 'month' ? rateInput * 12 : rateInput;
  const monthlyRatePercent = rateUnit === 'year' ? rateInput / 12 : rateInput;
  const monthlyRateDecimal = monthlyRatePercent / 100;

  return {
    loanAmount, currency, rateInput, rateUnit, termInput, termUnit, termMonths,
    annualRatePercent, monthlyRatePercent, monthlyRateDecimal,
    disbursementDate, paymentDay, method, rateType, margin, adjustPeriod,
    fees: { feeInsurance, feePrepay, feeApplication, feeManagement, feeNotary, feeCollection }
  };
}

/* ---------------------------------------------------------
   6. TÍNH NGÀY THANH TOÁN CHO TỪNG KỲ
--------------------------------------------------------- */
function getPaymentDate(disbursementDate, periodIndex, paymentDay) {
  const d = new Date(disbursementDate);
  d.setMonth(d.getMonth() + periodIndex);
  if (paymentDay === 'last') {
    // ngày cuối tháng: sang tháng sau rồi lùi lại 1 ngày
    d.setMonth(d.getMonth() + 1, 0);
  } else {
    d.setDate(parseInt(paymentDay, 10));
  }
  return d;
}

/* ---------------------------------------------------------
   7. LÕI TÍNH TOÁN — 4 PHƯƠNG THỨC
   Trả về { schedule: [...], totalInterest, totalPayment, firstPayment, lastPayment }
--------------------------------------------------------- */
function calculateSchedule(input) {
  const { loanAmount, termMonths, monthlyRateDecimal, method, disbursementDate, paymentDay,
          rateType, margin, adjustPeriod, fees } = input;
  const collectionFee = (fees && fees.feeCollection) || 0;

  const schedule = [];
  let balance = loanAmount;

  // Hàm lấy lãi suất tháng hiệu lực tại kỳ i (hỗ trợ lãi suất thả nổi)
  function effectiveMonthlyRate(periodIndex) {
    if (rateType !== 'floating') return monthlyRateDecimal;
    // Sau mỗi chu kỳ điều chỉnh, cộng thêm biên độ (mô phỏng đơn giản: áp dụng biên độ ngay từ chu kỳ điều chỉnh đầu tiên trở đi)
    const cyclesPassed = Math.floor(periodIndex / adjustPeriod);
    if (cyclesPassed === 0) return monthlyRateDecimal;
    return monthlyRateDecimal + (margin / 100 / 12);
  }

  if (method === 'declining') {
    // Dư nợ giảm dần: gốc chia đều, lãi tính trên dư nợ còn lại
    const principalPerPeriod = loanAmount / termMonths;
    for (let i = 0; i < termMonths; i++) {
      const r = effectiveMonthlyRate(i);
      const openBalance = balance;
      const interest = openBalance * r;
      const principal = i === termMonths - 1 ? openBalance : principalPerPeriod;
      const total = principal + interest + collectionFee;
      balance = openBalance - principal;
      schedule.push(buildRow(i, disbursementDate, paymentDay, openBalance, principal, interest, total, balance, collectionFee));
    }
  } else if (method === 'annuity') {
    // Trả góp đều: số tiền trả mỗi kỳ cố định (dùng lãi suất ban đầu để tính khoản trả cố định)
    const r0 = monthlyRateDecimal;
    const fixedPayment = r0 === 0
      ? loanAmount / termMonths
      : loanAmount * r0 / (1 - Math.pow(1 + r0, -termMonths));
    for (let i = 0; i < termMonths; i++) {
      const r = effectiveMonthlyRate(i);
      const openBalance = balance;
      let interest = openBalance * r;
      let payment = fixedPayment;
      let principal = payment - interest;
      if (i === termMonths - 1 || principal > openBalance) {
        principal = openBalance;
        payment = principal + interest;
      }
      payment += collectionFee;
      balance = openBalance - principal;
      schedule.push(buildRow(i, disbursementDate, paymentDay, openBalance, principal, interest, payment, balance, collectionFee));
    }
  } else if (method === 'interest-first') {
    // Trả lãi hàng tháng, gốc trả hết vào kỳ cuối
    for (let i = 0; i < termMonths; i++) {
      const r = effectiveMonthlyRate(i);
      const openBalance = balance;
      const interest = openBalance * r;
      const principal = i === termMonths - 1 ? openBalance : 0;
      const total = principal + interest + collectionFee;
      balance = openBalance - principal;
      schedule.push(buildRow(i, disbursementDate, paymentDay, openBalance, principal, interest, total, balance, collectionFee));
    }
  } else if (method === 'interest-only') {
    // Chỉ tính tiền lãi: không trả gốc trong toàn bộ lịch (ước tính riêng phần lãi phát sinh)
    for (let i = 0; i < termMonths; i++) {
      const r = effectiveMonthlyRate(i);
      const openBalance = loanAmount; // dư nợ gốc không đổi
      const interest = openBalance * r;
      const principal = 0;
      const total = interest + collectionFee;
      schedule.push(buildRow(i, disbursementDate, paymentDay, openBalance, principal, interest, total, openBalance, collectionFee));
    }
  }

  const totalInterest = schedule.reduce((s, row) => s + row.interest, 0);
  const totalPrincipal = schedule.reduce((s, row) => s + row.principal, 0);
  const totalCollectionFee = schedule.reduce((s, row) => s + row.collectionFee, 0);
  const totalPayment = schedule.reduce((s, row) => s + row.total, 0);

  return {
    schedule,
    totalInterest,
    totalPrincipal,
    totalCollectionFee,
    totalPayment,
    firstPayment: schedule[0] ? schedule[0].total : 0,
    lastPayment: schedule[schedule.length - 1] ? schedule[schedule.length - 1].total : 0
  };
}

function buildRow(i, disbursementDate, paymentDay, openBalance, principal, interest, total, closeBalance, collectionFee) {
  const date = getPaymentDate(disbursementDate, i + 1, paymentDay);
  return {
    stt: i + 1,
    date,
    dateStr: formatDate(date),
    openBalance,
    principal,
    interest,
    collectionFee: collectionFee || 0,
    total,
    closeBalance: Math.max(closeBalance, 0)
  };
}

/* ---------------------------------------------------------
   8. HIỂN THỊ KẾT QUẢ TỔNG QUAN + VÒNG TRÒN TỶ LỆ
--------------------------------------------------------- */
function renderSummary(input, result) {
  const { loanAmount, currency, annualRatePercent, monthlyRatePercent, termMonths, fees } = input;
  const totalFees = fees.feeInsurance + fees.feeApplication + fees.feeManagement + fees.feeNotary;
  const grandTotal = result.totalPayment + totalFees;

  const cards = [
    { label: 'Tổng tiền vay', value: formatCurrency(loanAmount, currency) },
    { label: 'Lãi suất áp dụng', value: `${annualRatePercent.toFixed(2)}%/năm (${monthlyRatePercent.toFixed(3)}%/tháng)` },
    { label: 'Thời hạn vay', value: `${termMonths} tháng (${(termMonths / 12).toFixed(1)} năm)` },
    { label: 'Khoản thanh toán đầu tiên', value: formatCurrency(result.firstPayment, currency) },
    { label: 'Khoản thanh toán cuối cùng', value: formatCurrency(result.lastPayment, currency) },
    { label: 'Tổng phí phụ (bảo hiểm, hồ sơ, quản lý, công chứng)', value: formatCurrency(totalFees, currency) },
    { label: 'Tổng phí thu hộ (cả kỳ hạn)', value: formatCurrency(result.totalCollectionFee || 0, currency) },
    { label: 'Tổng tiền lãi', value: formatCurrency(result.totalInterest, currency) },
    { label: 'Tổng tiền phải trả (gồm phí)', value: formatCurrency(grandTotal, currency), highlight: true }
  ];

  const grid = document.getElementById('summaryGrid');
  grid.innerHTML = cards.map(c => `
    <div class="summary-card ${c.highlight ? 'highlight' : ''}">
      <span class="label">${c.label}</span>
      <span class="value">${c.value}</span>
    </div>
  `).join('');

  // Vòng tròn tỷ lệ gốc / lãi
  const totalPrincipal = result.totalPrincipal || loanAmount;
  const totalAll = totalPrincipal + result.totalInterest;
  const principalRatio = totalAll > 0 ? totalPrincipal / totalAll : 1;
  const circumference = 2 * Math.PI * 68;
  const principalLength = circumference * principalRatio;
  const interestLength = circumference - principalLength;

  const ringPrincipal = document.getElementById('ringPrincipal');
  const ringInterest = document.getElementById('ringInterest');
  ringPrincipal.style.strokeDasharray = `${principalLength} ${circumference}`;
  ringInterest.style.strokeDasharray = `${interestLength} ${circumference}`;
  ringInterest.style.strokeDashoffset = -principalLength;

  document.getElementById('ringValue').textContent = `${Math.round(principalRatio * 100)}% / ${Math.round((1 - principalRatio) * 100)}%`;
}

/* ---------------------------------------------------------
   9. BIỂU ĐỒ CHART.JS
--------------------------------------------------------- */
function renderChart(input, result) {
  const ctx = document.getElementById('loanChart');
  if (state.chartInstance) state.chartInstance.destroy();

  const labels = result.schedule.map(r => 'Kỳ ' + r.stt);
  const principalData = result.schedule.map(r => Math.round(r.principal));
  const interestData = result.schedule.map(r => Math.round(r.interest));

  const rootStyles = getComputedStyle(document.documentElement);
  const principalColor = rootStyles.getPropertyValue('--principal-color').trim();
  const interestColor = rootStyles.getPropertyValue('--interest-color').trim();
  const textColor = rootStyles.getPropertyValue('--text').trim();

  let config;
  if (state.chartType === 'pie') {
    config = {
      type: 'pie',
      data: {
        labels: ['Tổng gốc', 'Tổng lãi'],
        datasets: [{
          data: [Math.round(result.totalPrincipal || 0), Math.round(result.totalInterest)],
          backgroundColor: [principalColor, interestColor]
        }]
      },
      options: { plugins: { legend: { labels: { color: textColor } } } }
    };
  } else {
    config = {
      type: state.chartType === 'line' ? 'line' : 'bar',
      data: {
        labels,
        datasets: [
          { label: 'Gốc', data: principalData, backgroundColor: principalColor, borderColor: principalColor, tension: .3 },
          { label: 'Lãi', data: interestData, backgroundColor: interestColor, borderColor: interestColor, tension: .3 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        scales: {
          x: { stacked: state.chartType === 'bar', ticks: { color: textColor, maxTicksLimit: 12 }, grid: { display: false } },
          y: { stacked: state.chartType === 'bar', ticks: { color: textColor } }
        },
        plugins: { legend: { labels: { color: textColor } } }
      }
    };
  }
  state.chartInstance = new Chart(ctx, config);
}

/* ---------------------------------------------------------
   10. BẢNG LỊCH TRẢ NỢ: RENDER, SORT, SEARCH, PHÂN TRANG
--------------------------------------------------------- */
function renderScheduleTable() {
  const tbody = document.getElementById('scheduleBody');
  const data = state.filteredSchedule;
  const start = (state.currentPage - 1) * state.pageSize;
  const pageData = data.slice(start, start + state.pageSize);

  const today = new Date();
  tbody.innerHTML = pageData.map(row => {
    const isCurrent = row.date.getMonth() === today.getMonth() && row.date.getFullYear() === today.getFullYear();
    return `
      <tr class="${isCurrent ? 'current-row' : ''}">
        <td>${row.stt}</td>
        <td>${row.dateStr}</td>
        <td>${formatNumber(row.openBalance)}</td>
        <td>${formatNumber(row.principal)}</td>
        <td>${formatNumber(row.interest)}</td>
        <td>${formatNumber(row.collectionFee)}</td>
        <td>${formatNumber(row.total)}</td>
        <td>${formatNumber(row.closeBalance)}</td>
      </tr>
    `;
  }).join('') || `<tr><td colspan="8" style="text-align:center;color:var(--text-secondary);">Không có dữ liệu phù hợp.</td></tr>`;

  renderPagination();
}

function renderPagination() {
  const totalPages = Math.max(1, Math.ceil(state.filteredSchedule.length / state.pageSize));
  const container = document.getElementById('pagination');
  let html = '';
  const maxButtons = 7;
  let startPage = Math.max(1, state.currentPage - 3);
  let endPage = Math.min(totalPages, startPage + maxButtons - 1);
  startPage = Math.max(1, endPage - maxButtons + 1);

  if (state.currentPage > 1) html += `<button class="page-btn" data-page="${state.currentPage - 1}"><i class="fa-solid fa-chevron-left"></i></button>`;
  for (let p = startPage; p <= endPage; p++) {
    html += `<button class="page-btn ${p === state.currentPage ? 'active' : ''}" data-page="${p}">${p}</button>`;
  }
  if (state.currentPage < totalPages) html += `<button class="page-btn" data-page="${state.currentPage + 1}"><i class="fa-solid fa-chevron-right"></i></button>`;

  container.innerHTML = html;
  container.querySelectorAll('.page-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.currentPage = parseInt(btn.dataset.page, 10);
      renderScheduleTable();
    });
  });
}

function applySortAndFilter() {
  const searchTerm = document.getElementById('scheduleSearch').value.trim().toLowerCase();
  let data = [...state.schedule];

  if (searchTerm) {
    data = data.filter(row =>
      String(row.stt).includes(searchTerm) ||
      row.dateStr.toLowerCase().includes(searchTerm)
    );
  }

  data.sort((a, b) => {
    let va = a[state.sortKey], vb = b[state.sortKey];
    if (state.sortKey === 'date') { va = a.date.getTime(); vb = b.date.getTime(); }
    if (va < vb) return state.sortDir === 'asc' ? -1 : 1;
    if (va > vb) return state.sortDir === 'asc' ? 1 : -1;
    return 0;
  });

  state.filteredSchedule = data;
  state.currentPage = 1;
  renderScheduleTable();
}

/* ---------------------------------------------------------
   11. TÍNH TOÁN CHÍNH — HÀM ĐIỀU PHỐI
--------------------------------------------------------- */
async function runCalculation() {
  if (!validateForm()) {
    showToast('Vui lòng kiểm tra lại các trường thông tin còn thiếu hoặc chưa hợp lệ.', 'error');
    return;
  }

  await showProgress();

  const input = readFormInput();
  const result = calculateSchedule(input);

  state.schedule = result.schedule;
  state.lastInput = input;
  state.lastResult = result;

  document.getElementById('result-section').classList.remove('hidden');
  document.getElementById('schedule-section').classList.remove('hidden');

  renderSummary(input, result);
  renderChart(input, result);
  applySortAndFilter();

  document.getElementById('result-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
  showToast('Tính toán hoàn tất! Xem chi tiết bên dưới.', 'success');
}

/* ---------------------------------------------------------
   12. SO SÁNH KHOẢN VAY GIỮA CÁC NGÂN HÀNG
--------------------------------------------------------- */
function runCompare() {
  const baseAmountStr = document.getElementById('loanAmount').value;
  const baseTermStr = document.getElementById('loanTerm').value;
  const baseAmount = parseFormattedNumber(baseAmountStr);
  const termUnit = document.getElementById('termUnit').value;
  const termInputRaw = parseInt(baseTermStr, 10);

  if (isNaN(baseAmount) || baseAmount <= 0 || isNaN(termInputRaw) || termInputRaw <= 0) {
    showToast('Vui lòng nhập Số tiền vay và Thời hạn vay ở phần trên trước khi so sánh.', 'error');
    return;
  }
  const termMonths = termUnit === 'year' ? termInputRaw * 12 : termInputRaw;
  const currency = document.getElementById('currency').value;

  const cards = document.querySelectorAll('.compare-card');
  const results = [];

  cards.forEach(card => {
    const name = card.querySelector('.bank-name').value.trim() || ('Ngân hàng ' + card.dataset.bank);
    const rate = parseDecimal(card.querySelector('.bank-rate').value);
    if (isNaN(rate) || rate <= 0) return;

    const monthlyRate = rate / 12 / 100;
    const fixedPayment = monthlyRate === 0
      ? baseAmount / termMonths
      : baseAmount * monthlyRate / (1 - Math.pow(1 + monthlyRate, -termMonths));
    const totalPayment = fixedPayment * termMonths;
    const totalInterest = totalPayment - baseAmount;

    results.push({ name, rate, monthlyPayment: fixedPayment, totalInterest, totalPayment });
  });

  if (results.length === 0) {
    showToast('Vui lòng nhập lãi suất cho ít nhất một ngân hàng.', 'error');
    return;
  }

  results.sort((a, b) => a.totalPayment - b.totalPayment);
  const bestBank = results[0];

  const tbody = document.getElementById('compareBody');
  tbody.innerHTML = results.map(r => `
    <tr class="${r.name === bestBank.name ? 'best-row' : ''}">
      <td>${r.name}</td>
      <td>${r.rate.toFixed(2)}%/năm</td>
      <td>${formatCurrency(r.monthlyPayment, currency)}</td>
      <td>${formatCurrency(r.totalInterest, currency)}</td>
      <td>${formatCurrency(r.totalPayment, currency)}</td>
    </tr>
  `).join('');

  document.getElementById('bestBankBanner').textContent =
    `${bestBank.name} có chi phí thấp nhất với tổng số tiền phải trả khoảng ${formatCurrency(bestBank.totalPayment, currency)}.`;

  document.getElementById('compareResult').classList.remove('hidden');
  showToast('Đã so sánh xong các ngân hàng.', 'success');
}

/* ---------------------------------------------------------
   13. LƯU TRỮ LOCALSTORAGE
--------------------------------------------------------- */
const STORAGE_KEY = 'vietinvest_loan_data_v1';

function saveToLocalStorage() {
  if (!state.lastInput) {
    showToast('Chưa có kết quả để lưu. Vui lòng tính toán trước.', 'error');
    return;
  }
  const formSnapshot = {
    loanAmount: document.getElementById('loanAmount').value,
    currency: document.getElementById('currency').value,
    interestRate: document.getElementById('interestRate').value,
    rateUnit: document.getElementById('rateUnit').value,
    loanTerm: document.getElementById('loanTerm').value,
    termUnit: document.getElementById('termUnit').value,
    disbursementDate: document.getElementById('disbursementDate').value,
    paymentDay: document.getElementById('paymentDay').value,
    method: document.querySelector('input[name="method"]:checked').value,
    rateType: document.querySelector('.seg-btn.active').dataset.rateType,
    margin: document.getElementById('margin').value,
    adjustPeriod: document.getElementById('adjustPeriod').value,
    fees: {
      feeInsurance: document.getElementById('feeInsurance').value,
      feePrepay: document.getElementById('feePrepay').value,
      feeApplication: document.getElementById('feeApplication').value,
      feeManagement: document.getElementById('feeManagement').value,
      feeNotary: document.getElementById('feeNotary').value,
      feeCollection: document.getElementById('feeCollection').value
    },
    savedAt: new Date().toISOString()
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(formSnapshot));
    showToast('Đã lưu thông tin khoản vay vào bộ nhớ trình duyệt.', 'success');
  } catch (e) {
    showToast('Không thể lưu dữ liệu: ' + e.message, 'error');
  }
}

async function loadFromLocalStorage() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    showToast('Chưa có dữ liệu nào được lưu trước đó.', 'error');
    return;
  }
  const ok = await confirmModal('Tải dữ liệu đã lưu', 'Thao tác này sẽ ghi đè các thông tin bạn đang nhập trong form. Bạn có muốn tiếp tục?');
  if (!ok) return;

  try {
    const data = JSON.parse(raw);
    document.getElementById('loanAmount').value = data.loanAmount || '';
    document.getElementById('currency').value = data.currency || 'VND';
    document.getElementById('interestRate').value = data.interestRate || '';
    document.getElementById('rateUnit').value = data.rateUnit || 'year';
    document.getElementById('loanTerm').value = data.loanTerm || '';
    document.getElementById('termUnit').value = data.termUnit || 'month';
    document.getElementById('disbursementDate').value = data.disbursementDate || '';
    document.getElementById('paymentDay').value = data.paymentDay || '10';
    document.getElementById('margin').value = data.margin || '';
    document.getElementById('adjustPeriod').value = data.adjustPeriod || '';

    const methodRadio = document.querySelector(`input[name="method"][value="${data.method}"]`);
    if (methodRadio) methodRadio.checked = true;

    document.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', b.dataset.rateType === data.rateType));
    toggleFloatingFields(data.rateType === 'floating');

    if (data.fees) {
      document.getElementById('feeInsurance').value = data.fees.feeInsurance || '';
      document.getElementById('feePrepay').value = data.fees.feePrepay || '';
      document.getElementById('feeApplication').value = data.fees.feeApplication || '';
      document.getElementById('feeManagement').value = data.fees.feeManagement || '';
      document.getElementById('feeNotary').value = data.fees.feeNotary || '';
      document.getElementById('feeCollection').value = data.fees.feeCollection || '';
    }

    showToast('Đã khôi phục dữ liệu đã lưu. Nhấn Tính toán để xem kết quả.', 'success');
  } catch (e) {
    showToast('Dữ liệu đã lưu bị lỗi, không thể khôi phục.', 'error');
  }
}

/* ---------------------------------------------------------
   14. XUẤT FILE: CSV / EXCEL / PDF / IN
--------------------------------------------------------- */
function exportCsv() {
  if (state.schedule.length === 0) {
    showToast('Chưa có dữ liệu lịch trả nợ để xuất.', 'error');
    return;
  }
  const header = ['STT', 'Ngày thanh toán', 'Dư nợ đầu kỳ', 'Gốc', 'Lãi', 'Phí thu hộ', 'Tổng phải trả', 'Dư nợ cuối kỳ'];
  const rows = state.schedule.map(r => [r.stt, r.dateStr, Math.round(r.openBalance), Math.round(r.principal), Math.round(r.interest), Math.round(r.collectionFee), Math.round(r.total), Math.round(r.closeBalance)]);
  let csv = '\uFEFF' + header.join(',') + '\n' + rows.map(row => row.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, 'lich-tra-no.csv');
  showToast('Đã xuất file CSV.', 'success');
}

function exportExcel() {
  if (state.schedule.length === 0) {
    showToast('Chưa có dữ liệu lịch trả nợ để xuất.', 'error');
    return;
  }
  const header = ['STT', 'Ngày thanh toán', 'Dư nợ đầu kỳ', 'Gốc', 'Lãi', 'Phí thu hộ', 'Tổng phải trả', 'Dư nợ cuối kỳ'];
  const rows = state.schedule.map(r => [r.stt, r.dateStr, Math.round(r.openBalance), Math.round(r.principal), Math.round(r.interest), Math.round(r.collectionFee), Math.round(r.total), Math.round(r.closeBalance)]);
  const wsData = [header, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Lich tra no');
  XLSX.writeFile(wb, 'lich-tra-no.xlsx');
  showToast('Đã xuất file Excel.', 'success');
}

function exportPdf() {
  if (state.schedule.length === 0) {
    showToast('Chưa có dữ liệu để xuất PDF.', 'error');
    return;
  }
  const element = document.getElementById('printArea');
  const opt = {
    margin: 10,
    filename: 'ket-qua-vay.pdf',
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: { scale: 2 },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
  };
  showToast('Đang tạo file PDF, vui lòng đợi...', 'info');
  html2pdf().set(opt).from(element).save();
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function printSchedule() {
  window.print();
}

/* ---------------------------------------------------------
   15. DARK MODE
--------------------------------------------------------- */
function toggleTheme() {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  document.documentElement.setAttribute('data-theme', isDark ? 'light' : 'dark');
  const icon = document.querySelector('#themeToggle i');
  icon.className = isDark ? 'fa-solid fa-moon' : 'fa-solid fa-sun';
  localStorage.setItem('vietinvest_theme', isDark ? 'light' : 'dark');
  if (state.lastResult) renderChart(state.lastInput, state.lastResult);
}

function initTheme() {
  const saved = localStorage.getItem('vietinvest_theme');
  if (saved === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
    document.querySelector('#themeToggle i').className = 'fa-solid fa-sun';
  }
}

/* ---------------------------------------------------------
   16. TOGGLE LÃI SUẤT THẢ NỔI
--------------------------------------------------------- */
function toggleFloatingFields(show) {
  document.getElementById('marginField').classList.toggle('hidden', !show);
  document.getElementById('adjustPeriodField').classList.toggle('hidden', !show);
}

/* ---------------------------------------------------------
   17. GẮN SỰ KIỆN — DOMContentLoaded
--------------------------------------------------------- */
document.addEventListener('DOMContentLoaded', () => {
  initTheme();

  // Định dạng số cho các ô nhập tiền
  attachThousandFormatter(document.getElementById('loanAmount'));
  attachThousandFormatter(document.getElementById('feeInsurance'));
  attachThousandFormatter(document.getElementById('feeApplication'));
  attachThousandFormatter(document.getElementById('feeManagement'));
  attachThousandFormatter(document.getElementById('feeNotary'));
  attachThousandFormatter(document.getElementById('feeCollection'));

  // Đặt ngày giải ngân mặc định là hôm nay
  const todayStr = new Date().toISOString().split('T')[0];
  document.getElementById('disbursementDate').value = todayStr;

  // Chip thời hạn nhanh
  document.querySelectorAll('.chip').forEach(chip => {
    chip.addEventListener('click', () => {
      document.getElementById('loanTerm').value = chip.dataset.term;
      document.getElementById('termUnit').value = 'month';
      document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
    });
  });

  // Loại lãi suất cố định / thả nổi
  document.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      toggleFloatingFields(btn.dataset.rateType === 'floating');
    });
  });

  // Submit form tính toán
  document.getElementById('loanForm').addEventListener('submit', (e) => {
    e.preventDefault();
    runCalculation();
  });

  // Làm mới
  document.getElementById('btnReset').addEventListener('click', async () => {
    const ok = await confirmModal('Làm mới dữ liệu', 'Toàn bộ thông tin đang nhập sẽ bị xóa. Bạn có chắc chắn?');
    if (!ok) return;
    document.getElementById('loanForm').reset();
    document.getElementById('disbursementDate').value = todayStr;
    document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
    document.querySelectorAll('.field-error').forEach(e => e.textContent = '');
    document.querySelectorAll('input.invalid').forEach(i => i.classList.remove('invalid'));
    toggleFloatingFields(false);
    document.getElementById('result-section').classList.add('hidden');
    document.getElementById('schedule-section').classList.add('hidden');
    showToast('Đã làm mới biểu mẫu.', 'success');
  });

  // Lưu / Tải dữ liệu
  document.getElementById('btnSave').addEventListener('click', saveToLocalStorage);
  document.getElementById('btnLoad').addEventListener('click', loadFromLocalStorage);

  // Xuất file
  document.getElementById('btnExportCsv').addEventListener('click', exportCsv);
  document.getElementById('btnExportExcel').addEventListener('click', exportExcel);
  document.getElementById('btnExportPdf').addEventListener('click', exportPdf);
  document.getElementById('btnPrint').addEventListener('click', printSchedule);

  // Dark mode
  document.getElementById('themeToggle').addEventListener('click', toggleTheme);

  // Tìm kiếm bảng lịch trả nợ
  document.getElementById('scheduleSearch').addEventListener('input', applySortAndFilter);

  // Sắp xếp bảng
  document.querySelectorAll('#scheduleTable thead th').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (state.sortKey === key) {
        state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.sortKey = key;
        state.sortDir = 'asc';
      }
      applySortAndFilter();
    });
  });

  // Tab biểu đồ
  document.querySelectorAll('.chart-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.chart-tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.chartType = btn.dataset.chart;
      if (state.lastResult) renderChart(state.lastInput, state.lastResult);
    });
  });

  // So sánh ngân hàng
  document.getElementById('btnCompare').addEventListener('click', runCompare);

  // Điều hướng menu — active link theo scroll
  const navLinks = document.querySelectorAll('.nav-link');
  navLinks.forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const target = document.getElementById(link.dataset.target);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      navLinks.forEach(l => l.classList.remove('active'));
      link.classList.add('active');
    });
  });
});
