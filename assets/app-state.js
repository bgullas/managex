/* ManAgeX shared client-side state layer.
   Vanilla JS store backed by localStorage. Loaded by both index.html and resident-app.html.
   Both documents share the same localStorage origin (GitHub Pages), so data created in one
   is visible in the other on next load/refresh. */
(function (global) {
  const STORAGE_KEY = 'managex_state_v1';
  const CUR_USER_KEY = 'managex_cur_user';

  function seed() {
    return {
      units: [
        { unit: '#02-14', block: 'Tower A', shareValue: 6, giro: true, owner: 'Rajesh Kumar', email: 'rajesh.k@email.com', phone: '+65 9876 5432', occType: 'Owner-occupied', residents: 4, residentsNote: 'spouse, 2 children', monthlyFee: 850, feeStatus: 'Paid' },
        { unit: '#04-22', block: 'Tower A', shareValue: 5, owner: 'Lee Hwee Leng', email: 'hwee.leng@gmail.com', phone: '+65 8234 5678', occType: 'Renting out', residents: 2, residentsNote: 'tenants', monthlyFee: 850, feeStatus: 'Partial' },
        { unit: '#07-08', block: 'Tower A', shareValue: 7, owner: 'Noor Fadhilah', email: 'noor.f@proton.me', phone: '+65 9345 6789', occType: 'Owner-occupied', residents: 5, residentsNote: 'spouse, 2 child, DW', monthlyFee: 850, feeStatus: 'Paid' },
        { unit: '#11-03', block: 'Tower B', shareValue: 6, owner: 'Chen Wei Liang', email: 'cwl@outlook.sg', phone: '+65 9555 1212', occType: 'Owner overseas', residents: 3, residentsNote: 'renting family', monthlyFee: 850, feeStatus: 'Overdue' },
        { unit: '#12-17', block: 'Tower B', shareValue: 5, owner: 'Arjun Sharma', email: 'arjun.sg@icloud.com', phone: '+65 9888 4411', occType: 'Owner-occupied', residents: 2, residentsNote: 'spouse', monthlyFee: 850, feeStatus: 'Paid' },
      ],
      pendingApprovals: [
        { id: 'app1', type: 'Car registration', unit: '#08-14', detail: 'Log card uploaded', when: '2h ago' },
        { id: 'app2', type: 'New tenant', unit: '#04-22', detail: 'Tenancy agreement', when: '5h ago' },
        { id: 'app3', type: 'Sub-tenant', unit: '#11-08', detail: 'Relationship: Renting', when: '1d ago' },
        { id: 'app4', type: 'Car reg', unit: '#02-33', detail: 'Log card uploaded', when: '2d ago' },
      ],
      pendingTenants: [
        { id: 'pt1', name: 'Tan Kim Seng', role: 'Sub-tenant', unit: '#04-22', detail: 'Relationship: Renting · Tenancy agreement uploaded', when: '5 hours ago', av: 'TK', avClass: 'av-g' },
        { id: 'pt2', name: 'Muhammad Irfan', role: 'New owner', unit: '#08-01', detail: 'Ownership document uploaded', when: '2 days ago', av: 'MI', avClass: 'av-r' },
        { id: 'pt3', name: 'Sri Lakshmi', role: 'Domestic worker', unit: '#07-08', detail: 'Added by owner Noor Fadhilah · Pending work permit verification', when: '3 days ago', av: 'SL', avClass: 'av-t' },
      ],
      vehicles: [
        { plate: 'SKA1234B', unit: '#02-14', owner: 'Rajesh Kumar', type: 'Car', logCard: 'Uploaded', status: 'Approved' },
        { plate: 'SLB4567D', unit: '#02-14', owner: 'Rajesh Kumar', type: 'Car', logCard: 'Uploaded', status: 'Approved' },
        { plate: 'SHA7890C', unit: '#04-22', owner: 'Lee Hwee Leng', type: 'Car', logCard: 'Uploaded', status: 'Approved' },
        { plate: 'SBA4411G', unit: '#12-17', owner: 'Arjun Sharma', type: 'Car', logCard: 'Pending review', status: 'Under review' },
      ],
      guests: [
        { id: 'g1', name: 'David Tan Wei Ming', unit: '#07-08', phone: '+65 9123 4567', plate: '', validFrom: '2025-06-24T10:00', validTo: '2025-06-24T23:00', status: 'Active', qrId: 'GX-240624-4821' },
        { id: 'g2', name: 'SJK4521T vehicle pass', unit: '#02-14', phone: '', plate: 'SJK4521T', validFrom: '2025-06-24T08:00', validTo: '2025-06-24T18:00', status: 'Pending ANPR', qrId: 'GX-240624-4822' },
        { id: 'g3', name: 'Priya Rajan', unit: '#12-17', phone: '', plate: '', validFrom: '2025-06-24T10:34', validTo: '2025-06-24T12:52', status: 'Departed', qrId: 'GX-240624-4799' },
      ],
      accessLog: [
        { time: '10:41am', identity: 'David Tan Wei Ming — QR scan', gate: 'Gate A', method: 'QR code', unit: '#07-08', outcome: 'Granted' },
        { time: '10:38am', identity: 'SJK4521T — ANPR scan', gate: 'Car park', method: 'ANPR', unit: '#02-14', outcome: 'Pending' },
        { time: '10:33am', identity: 'Resident access card · #12-05', gate: 'Gate B', method: 'Access card', unit: '#12-05', outcome: 'Granted' },
        { time: '10:29am', identity: 'SKL8812 — unregistered', gate: 'Car park', method: 'ANPR', unit: '—', outcome: 'Denied' },
        { time: '10:22am', identity: 'FIN G1234567A — QR scan', gate: 'Gate A', method: 'QR code', unit: '#03-18', outcome: 'Granted' },
        { time: '10:11am', identity: 'Parcel delivery — walk-in', gate: 'Gate A', method: 'Manual', unit: '#09-22', outcome: 'Granted' },
      ],
      feeRecords: {
        '#02-14': { Jan: 'paid', Feb: 'paid', Mar: 'paid', Apr: 'paid', May: 'paid', Jun: 'paid', Jul: 'unpaid', Aug: 'unpaid', Sep: 'unpaid', Oct: 'unpaid', Nov: 'unpaid', Dec: 'unpaid' },
        '#04-22': { Jan: 'paid', Feb: 'paid', Mar: 'paid', Apr: 'partial', May: 'unpaid', Jun: 'unpaid', Jul: 'unpaid', Aug: 'unpaid', Sep: 'unpaid', Oct: 'unpaid', Nov: 'unpaid', Dec: 'unpaid' },
        '#07-08': { Jan: 'paid', Feb: 'paid', Mar: 'paid', Apr: 'paid', May: 'paid', Jun: 'paid', Jul: 'unpaid', Aug: 'unpaid', Sep: 'unpaid', Oct: 'unpaid', Nov: 'unpaid', Dec: 'unpaid' },
        '#11-03': { Jan: 'paid', Feb: 'paid', Mar: 'partial', Apr: 'overdue', May: 'overdue', Jun: 'overdue', Jul: 'unpaid', Aug: 'unpaid', Sep: 'unpaid', Oct: 'unpaid', Nov: 'unpaid', Dec: 'unpaid' },
        '#12-17': { Jan: 'paid', Feb: 'paid', Mar: 'paid', Apr: 'paid', May: 'paid', Jun: 'paid', Jul: 'unpaid', Aug: 'unpaid', Sep: 'unpaid', Oct: 'unpaid', Nov: 'unpaid', Dec: 'unpaid' },
      },
      payments: [
        { unit: '#02-14', date: '1 Jun', period: 'Jun 2025', amount: 850, method: 'PayNow', ref: 'RG-0214-JUN25' },
        { unit: '#02-14', date: '1 May', period: 'May 2025', amount: 850, method: 'PayNow', ref: 'RG-0214-MAY25' },
        { unit: '#02-14', date: '2 Apr', period: 'Apr 2025', amount: 850, method: 'PayNow', ref: 'RG-0214-APR25' },
      ],
      monthlyCollection: [
        { month: 'January', expected: 231600, collected: 229800 },
        { month: 'February', expected: 231600, collected: 228400 },
        { month: 'March', expected: 231600, collected: 225100 },
        { month: 'April', expected: 231600, collected: 220800 },
        { month: 'May', expected: 231600, collected: 221400 },
        { month: 'June', expected: 231600, collected: 218400 },
      ],
      facilities: [
        { name: 'Tennis Court A–D', category: 'Sports', capacity: '4 per court', rules: '1h slots · 7am–10pm', maxPerUnit: 4, status: 'Active' },
        { name: 'Swimming Pool', category: 'Leisure', capacity: '30 pax', rules: 'Open access', maxPerUnit: 0, status: 'Active' },
        { name: 'Karaoke Room', category: 'Entertainment', capacity: '10 pax', rules: '2h slots · 4pm–12am', maxPerUnit: 2, status: 'Active' },
        { name: 'Function Room A', category: 'Event', capacity: '80 pax', rules: 'Half / full day', maxPerUnit: 2, status: 'Active' },
        { name: 'BBQ Pits (3)', category: 'Outdoor', capacity: '15 per pit', rules: 'Evening slot', maxPerUnit: 2, status: 'Maintenance' },
        { name: 'Games Room', category: 'Leisure', capacity: '15 pax', rules: 'Open access', maxPerUnit: 0, status: 'Active' },
        { name: 'Gymnasium', category: 'Fitness', capacity: '20 pax', rules: 'Open access · 6am–11pm', maxPerUnit: 0, status: 'Active' },
      ],
      bookings: [
        { id: 'b1', date: '2025-06-24', facility: 'Tennis Court A', unit: '#02-14', time: '9am', cls: 'bc-teal' },
        { id: 'b2', date: '2025-06-24', facility: 'Swimming Pool', unit: '#07-08', time: '2pm', cls: 'bc-blue' },
        { id: 'b3', date: '2025-06-25', facility: 'Karaoke Room', unit: '#12-17', time: '7pm', cls: 'bc-purple' },
        { id: 'b4', date: '2025-06-27', facility: 'Tennis Court C', unit: '#04-22', time: '8am', cls: 'bc-teal' },
        { id: 'b5', date: '2025-06-27', facility: 'Function Room A', unit: '#11-03', time: '6pm', cls: 'bc-purple' },
        { id: 'b6', date: '2025-06-28', facility: 'Tennis Court A', unit: '#02-14', time: '10:00–11:00am', cls: 'bc-teal' },
        { id: 'b7', date: '2025-06-29', facility: 'Tennis Court B', unit: '#07-08', time: '9am', cls: 'bc-teal' },
        { id: 'b8', date: '2025-06-30', facility: 'Tennis Court D', unit: '#02-14', time: '7am', cls: 'bc-teal' },
      ],
      maintenanceTickets: [
        { id: 'mt1', unit: '#04-22', category: 'Plumbing', desc: 'Kitchen sink leaking under cabinet', priority: 'High', status: 'Open', vendor: '', raised: '2 hours ago', photo: null },
        { id: 'mt2', unit: '#02-14', category: 'Electrical', desc: 'Corridor light flickering outside unit', priority: 'Medium', status: 'In progress', vendor: 'BrightSpark Electrical', raised: '1 day ago', photo: null },
        { id: 'mt3', unit: '#12-17', category: 'Lift', desc: 'Lift B making grinding noise', priority: 'High', status: 'In progress', vendor: 'Otis Lift Maintenance', raised: '2 days ago', photo: null },
        { id: 'mt4', unit: '#07-08', category: 'Pest control', desc: 'Ants near balcony', priority: 'Low', status: 'Resolved', vendor: 'Rentokil', raised: '5 days ago', photo: null },
      ],
      announcements: [
        { id: 'an1', title: 'BBQ Pits — maintenance', body: 'BBQ Pits 1–3 will be closed 25–27 Jun for deck resurfacing. Bookings during this period have been cancelled and refunded.', priority: 'High', audience: 'All', posted: '22 Jun 2025' },
        { id: 'an2', title: 'AGM Notice — 2025', body: 'The Annual General Meeting will be held on 20 Jul 2025, 7:30pm at Function Room A. All owners are encouraged to attend.', priority: 'High', audience: 'All', posted: '15 Jun 2025' },
        { id: 'an3', title: 'Water supply interruption', body: 'Tower B will experience a water supply interruption on 26 Jun, 10pm–6am for pipe maintenance.', priority: 'Medium', audience: 'Tower B', posted: '20 Jun 2025' },
      ],
      documents: [
        { id: 'd1', name: 'MCST By-Laws (2024 Edition)', category: 'By-laws', date: '2024-01-10', size: '420 KB' },
        { id: 'd2', name: 'AGM Minutes — 2024', category: 'AGM minutes', date: '2024-07-22', size: '180 KB' },
        { id: 'd3', name: 'Building Insurance Certificate 2025', category: 'Insurance', date: '2025-01-05', size: '95 KB' },
        { id: 'd4', name: 'Fire Safety Certificate 2025', category: 'Insurance', date: '2025-02-12', size: '88 KB' },
        { id: 'd5', name: 'House Rules — Pets & Renovation', category: 'By-laws', date: '2023-11-01', size: '210 KB' },
      ],
      polls: [
        {
          id: 'p1', title: 'AGM 2025 — Approve repainting budget of $180,000', status: 'Open',
          category: 'AGM Resolution', resolutionType: 'Special resolution',
          options: [{ label: 'Approve', votes: 0 }, { label: 'Reject', votes: 0 }, { label: 'Abstain', votes: 0 }],
          voters: {}, proxyVotes: [],
        },
        {
          id: 'p2', title: 'Re-elect MC Chairperson — Mdm Tan Siew Hoon', status: 'Closed',
          category: 'AGM Resolution', resolutionType: 'Ordinary resolution',
          options: [{ label: 'Yes', votes: 198 }, { label: 'No', votes: 24 }],
          voters: {}, proxyVotes: [],
        },
      ],
      parcels: [
        { id: 'pa1', unit: '#02-14', courier: 'Lazada Express', desc: '1 box', received: '24 Jun, 9:15am', status: 'Pending collection' },
        { id: 'pa2', unit: '#07-08', courier: 'Ninja Van', desc: '2 parcels', received: '23 Jun, 4:40pm', status: 'Collected' },
        { id: 'pa3', unit: '#12-17', courier: 'SingPost', desc: 'Registered mail', received: '24 Jun, 11:02am', status: 'Pending collection' },
      ],
      vendors: [
        { id: 'v1', name: 'Otis Lift Maintenance', category: 'Lift maintenance', contact: '+65 6555 1234', contractExpiry: '2025-09-30', contractValue: 24000, contractStartDate: '2024-09-30', renewalTerms: 'Fixed term — manual renewal', contractDocName: 'otis-lift-contract-2024.pdf', contractHistory: [] },
        { id: 'v2', name: 'BrightSpark Electrical', category: 'Electrical', contact: '+65 6555 9876', contractExpiry: '2026-02-15', contractValue: 9600, contractStartDate: '2025-02-15', renewalTerms: 'Auto-renew annually', contractDocName: null, contractHistory: [] },
        { id: 'v3', name: 'CleanCo Pte Ltd', category: 'Cleaning', contact: '+65 6555 4567', contractExpiry: '2025-07-20', contractValue: 86400, contractStartDate: '2024-07-20', renewalTerms: 'Fixed term — manual renewal', contractDocName: 'cleanco-contract-2024.pdf', contractHistory: [] },
        { id: 'v4', name: 'GreenScape Landscaping', category: 'Landscaping', contact: '+65 6555 7788', contractExpiry: '2025-12-01', contractValue: 18000, contractStartDate: '2024-12-01', renewalTerms: 'Month-to-month', contractDocName: null, contractHistory: [] },
        { id: 'v5', name: 'SecureGuard Services', category: 'Security', contact: '+65 6555 3322', contractExpiry: '2025-08-05', contractValue: 144000, contractStartDate: '2024-08-05', renewalTerms: 'Fixed term — manual renewal', contractDocName: 'secureguard-contract-2024.pdf', contractHistory: [] },
      ],
      minutesRegister: [
        { id: 'mr1', meetingType: 'AGM', meetingDate: '2024-07-22', docRef: 'AGM Minutes — 2024', displayedFrom: '2024-07-25' },
        { id: 'mr2', meetingType: 'Council Meeting', meetingDate: '2025-05-10', docRef: 'Council Meeting Minutes — May 2025', displayedFrom: '2025-05-13' },
        { id: 'mr3', meetingType: 'Extraordinary General Meeting', meetingDate: '2025-06-20', docRef: 'EGM Minutes — Jun 2025', displayedFrom: '2025-06-21' },
      ],
      quoteThreshold: 3000,
      workItems: [
        {
          id: 'wi1', description: 'Repaint exterior facade Towers A & B', category: 'Repainting', estimatedValue: 180000,
          quotations: [
            { id: 'q1', vendorName: 'ColourCoat Pte Ltd', amount: 175000, submittedDate: '2025-05-02', status: 'Received' },
            { id: 'q2', vendorName: 'Nippon Paint Projects', amount: 182000, submittedDate: '2025-05-04', status: 'Under review' },
          ],
        },
        {
          id: 'wi2', description: 'Replace lobby CCTV system', category: 'Security upgrade', estimatedValue: 12000,
          quotations: [
            { id: 'q3', vendorName: 'SecureGuard Services', amount: 11500, submittedDate: '2025-06-01', status: 'Awarded' },
          ],
        },
      ],
      councilMembers: [
        { id: 'cm1', name: 'Tan Siew Hoon', role: 'Chairman', unit: '#12-17', termStart: '2024-07-22', termEnd: '2027-07-22' },
        { id: 'cm2', name: 'Rajesh Kumar', role: 'Secretary', unit: '#02-14', termStart: '2024-07-22', termEnd: '2027-07-22' },
        { id: 'cm3', name: 'Lee Hwee Leng', role: 'Treasurer', unit: '#04-22', termStart: '2024-07-22', termEnd: '2027-07-22' },
        { id: 'cm4', name: 'Noor Fadhilah', role: 'Member', unit: '#07-08', termStart: '2024-07-22', termEnd: '2027-07-22' },
      ],
      governance: {
        lastAGMDate: '2024-07-22',
      },
      paynow: {
        mode: 'generated',
        uen: '202411234A',
        refPrefix: 'RG',
        uploadedQrDataUrl: null,
        uploadedQrName: null,
      },
      platform: {
        maCompanies: [
          { id: 'ma1', name: 'Frontline Property Management', logoDataUrl: null, contactEmail: 'admin@frontline-pm.sg', status: 'Active',
            modulesEnabled: { residents: true, operations: true, governance: true, finance: true },
            propertyIds: ['prop-riviera', 'prop-b', 'prop-c'] },
          { id: 'ma2', name: 'Harbourfront Estate Management', logoDataUrl: null, contactEmail: 'contact@harbourfront-em.sg', status: 'Active',
            modulesEnabled: { residents: true, operations: true, governance: false, finance: true },
            propertyIds: ['prop-d'] },
          { id: 'ma3', name: 'Greenview Facilities Pte Ltd', logoDataUrl: null, contactEmail: 'hello@greenview-fm.sg', status: 'Active',
            modulesEnabled: { residents: true, operations: false, governance: false, finance: false },
            propertyIds: ['prop-e'] },
        ],
        properties: [
          { id: 'prop-riviera', maCompanyId: 'ma1', name: 'Riviera Gardens', address: 'Bishan, SG', units: 312, logoDataUrl: null, status: 'Active' },
          { id: 'prop-b', maCompanyId: 'ma1', name: 'Marina Breeze Residences', address: 'Marina Bay, SG', units: 188, logoDataUrl: null, status: 'Active' },
          { id: 'prop-c', maCompanyId: 'ma1', name: 'Orchard Heights', address: 'Orchard, SG', units: 96, logoDataUrl: null, status: 'Active' },
          { id: 'prop-d', maCompanyId: 'ma2', name: 'Harbour Vista', address: 'Telok Blangah, SG', units: 240, logoDataUrl: null, status: 'Active' },
          { id: 'prop-e', maCompanyId: 'ma3', name: 'Greenview Park', address: 'Yishun, SG', units: 150, logoDataUrl: null, status: 'Active' },
        ],
        currentMACompanyId: 'ma1',
        currentPropertyId: 'prop-riviera',
      },
      contractorSchedule: [
        { id: 'cs1', vendorName: 'Otis Lift Maintenance', purpose: 'Monthly lift servicing', date: '2025-06-25', window: '9:00am–12:00pm', status: 'Confirmed' },
        { id: 'cs2', vendorName: 'CleanCo Pte Ltd', purpose: 'Common area deep clean', date: '2025-06-26', window: '8:00am–5:00pm', status: 'Confirmed' },
        { id: 'cs3', vendorName: 'GreenScape Landscaping', purpose: 'Garden trimming & pest spray', date: '2025-06-27', window: '7:00am–11:00am', status: 'Pending' },
      ],
      renovationRequests: [],
      feedback: [],
      /* The buildings on the estate. Each is a tower or a block; an estate can have both. */
      blocks: [{ id: 'bk1', kind: 'Tower', name: 'A', floors: 15 }, { id: 'bk2', kind: 'Tower', name: 'B', floors: 15 }],
      /* The year's budget, by fund and category. fyStart is the first day of the financial year. */
      budgets: [
        { id: 'bg1', fyStart: '2025-01-01', lines: [
          { id: 'bl1', fund: 'Management', category: 'Cleaning', amount: 86400 }, { id: 'bl2', fund: 'Management', category: 'Security', amount: 144000 },
          { id: 'bl3', fund: 'Management', category: 'Lift maintenance', amount: 24000 }, { id: 'bl4', fund: 'Management', category: 'Landscaping', amount: 18000 },
          { id: 'bl5', fund: 'Management', category: 'Utilities', amount: 60000 }, { id: 'bl6', fund: 'Management', category: 'Insurance', amount: 16000 },
          { id: 'bl7', fund: 'Management', category: 'Managing agent fee', amount: 72000 }, { id: 'bl8', fund: 'Management', category: 'General repairs', amount: 25000 },
          { id: 'bl9', fund: 'Sinking', category: 'Repainting', amount: 180000 }, { id: 'bl10', fund: 'Sinking', category: 'Lift replacement', amount: 15000 },
        ] },
      ],
      /* How the management corporation appears on InvoiceNow files. */
      einvoice: { legalName: 'The Management Corporation Strata Title Plan No. 2890', uen: 'T02MC2890K', gstRegNo: 'M90367890K', street: '21 Bishan Street 15', postal: '579801', peppolId: '' },
      /* Money seen on the bank statement and which unit it was matched to. */
      bankLines: [],
      /* Refundable deposits. depositRules says which bookings and works carry one. */
      depositRules: { renovation: 1000, moving: 300, facilities: { 'Function Room A': 200, 'BBQ Pits (3)': 50 } },
      deposits: [
        { id: 'dp1', refId: 'manual-1', unit: '#12-17', kind: 'Renovation', desc: 'Bathroom re-tiling', amount: 1000, status: 'Held', takenOn: '2025-06-02', method: 'PayNow' },
        { id: 'dp2', refId: 'manual-2', unit: '#07-08', kind: 'Facility booking', desc: 'Function Room A on 2025-05-18', amount: 200, status: 'Refunded', takenOn: '2025-05-10', settledOn: '2025-05-20', refunded: 200, deduction: 0, note: '', method: 'PayNow' },
      ],
      events: [
        { id: 'ev1', title: 'National Day poolside gathering', date: '2025-08-09', time: '5:00pm', venue: 'Pool deck', desc: 'Light refreshments. All residents welcome.' },
        { id: 'ev2', title: 'Fire drill', date: '2025-07-05', time: '10:00am', venue: 'All towers', desc: 'Alarms will sound. Please use the stairs and gather at the assembly point.' },
      ],
      /* People a resident has asked to add to their household; the office approves. */
      householdMembers: [],
      /* Requests to move in or out; the office approves, the gate is told. */
      moveRequests: [
        { id: 'mv1', unit: '#04-22', kind: 'Move in', date: '2025-06-28', window: 'Morning (9am to 12pm)', mover: 'Shalom Movers', plate: 'GBD1234K', contact: '+65 8234 5678', notes: 'New tenants. One 14-foot lorry.', status: 'Approved', submitted: '2025-06-20' },
        { id: 'mv2', unit: '#11-03', kind: 'Move out', date: '2025-07-02', window: 'Afternoon (1pm to 5pm)', mover: 'Self-move', plate: '', contact: '+65 9555 1212', notes: '', status: 'Pending review', submitted: '2025-06-23' },
      ],
      /* Security desk. */
      incidents: [
        { id: 'in1', date: '2025-06-23', time: '11:20pm', category: 'Noise', location: 'Tower B, level 9', desc: 'Loud music reported by #09-12. Officer attended; resident lowered the volume.', reportedBy: 'Night shift', status: 'Closed', action: 'Verbal reminder given' },
        { id: 'in2', date: '2025-06-24', time: '8:05am', category: 'Damage', location: 'Car park B1, lot 42', desc: 'Barrier arm found bent. CCTV being reviewed.', reportedBy: 'Morning shift', status: 'Open', action: '' },
      ],
      patrolPoints: [
        { id: 'pp1', name: 'Main gate' }, { id: 'pp2', name: 'Car park B1' }, { id: 'pp3', name: 'Pool and clubhouse' },
        { id: 'pp4', name: 'Tower A lobby' }, { id: 'pp5', name: 'Tower B lobby' }, { id: 'pp6', name: 'Rear service gate' },
      ],
      patrolRounds: [
        { id: 'pr1', date: '2025-06-24', startedAt: '2:00am', finishedAt: '2:35am', by: 'Night shift', checks: { pp1: '2:02am', pp2: '2:09am', pp3: '2:15am', pp4: '2:21am', pp5: '2:27am', pp6: '2:33am' }, note: '' },
      ],
      /* Personal data: how long visitor records are kept, and whether an identity number is taken at the gate. */
      privacy: { visitorRetentionDays: 90, collectId: false, idReason: '' },
      /* Hours allowed to resolve a work order, by priority. */
      slaHours: { High: 4, Medium: 24, Low: 72 },
      pmSchedules: [
        { id: 'pm1', asset: 'Lifts 1 to 6', task: 'Monthly servicing', vendor: 'Otis Lift Maintenance', months: 1, lastDone: '2025-05-27', nextDue: '2025-06-27' },
        { id: 'pm2', asset: 'Fire pumps and hose reels', task: 'Quarterly test run', vendor: 'BrightSpark Electrical', months: 3, lastDone: '2025-03-10', nextDue: '2025-06-10' },
        { id: 'pm3', asset: 'Water tanks', task: 'Cleaning and disinfection', vendor: 'CleanCo Pte Ltd', months: 12, lastDone: '2024-09-15', nextDue: '2025-09-15' },
        { id: 'pm4', asset: 'Standby generator', task: 'Load test', vendor: 'BrightSpark Electrical', months: 6, lastDone: '2025-02-01', nextDue: '2025-08-01' },
      ],
      /* Strata ledger. Rates are dollars per share value per month; contributions are raised quarterly. */
      ledger: { mgmtRate: 110, sinkRate: 30, gstRegistered: true, gstRate: 9, interestRate: 10, dueDays: 30, openingMgmt: 182000, openingSink: 1240000 },
      levyInvoices: sampleInvoices(),
      receipts: [],
      fundExpenses: [
        { id: 'fx1', date: '2025-05-12', fund: 'Management', category: 'Cleaning', payee: 'CleanCo Pte Ltd', desc: 'Cleaning contract, May', amount: 7200 },
        { id: 'fx2', date: '2025-06-03', fund: 'Sinking', category: 'Lift replacement', payee: 'Otis Lift Maintenance', desc: 'Lift 3 traction machine overhaul', amount: 18500 },
      ],
      arrearsActions: [
        { id: 'aa1', unit: '#11-03', date: '2025-05-20', kind: 'First reminder', amount: 3993.6 },
      ],
      meetings: [
        {
          id: 'mt1', type: 'Annual General Meeting', date: '2025-07-24', time: '7:30pm', venue: 'Function Room A', noticeSentOn: '', status: 'Planned',
          attendance: {},
          motions: [
            { id: 'mo1', title: 'To adopt the audited accounts for the financial year', resolutionType: 'Ordinary resolution', votes: {} },
            { id: 'mo2', title: 'To repaint Towers A and B at a cost of up to $180,000 from the sinking fund', resolutionType: 'Special resolution', votes: {} },
          ],
        },
      ],
      buildingProfile: { yearBuilt: 2002, over24m: true, fireSystem: true, lifts: 6, escalators: 0, pool: true, evChargers: 4 },
      complianceItems: [
        { id: 'cp1', name: 'Lifts 1 to 6: Permit to Operate', authority: 'BCA', months: 12, basis: 'Renewed each year after the annual inspection and test.', lastDone: '2024-06-10', nextDue: '2025-06-10', notes: '' },
        { id: 'cp2', name: 'Annual audit of accounts', authority: 'BMSMA', months: 12, basis: 'Audited accounts are presented at the annual general meeting.', lastDone: '2024-07-10', nextDue: '2025-07-10', notes: '' },
        { id: 'cp3', name: 'Pool water sample to an accredited lab', authority: 'NEA', months: 1, basis: 'Monthly sample; results by the 14th of the following month.', lastDone: '2025-06-14', nextDue: '2025-07-14', notes: '' },
        { id: 'cp4', name: 'Fire Certificate renewal', authority: 'SCDF', months: 12, basis: 'Buildings over 24 m with a fire alarm, sprinkler or wet riser. Apply 2 months before expiry.', lastDone: '2024-08-10', nextDue: '2025-08-10', notes: '' },
        { id: 'cp5', name: 'Building insurance renewal', authority: 'BMSMA', months: 12, basis: 'The management corporation must keep the building insured.', lastDone: '2024-12-31', nextDue: '2025-12-31', notes: '' },
        { id: 'cp6', name: 'Periodic Facade Inspection', authority: 'BCA', months: 84, basis: 'Every 7 years once a building is over 20 years old.', lastDone: '', nextDue: '2026-03-31', notes: '' },
        { id: 'cp7', name: 'Periodic Structural Inspection', authority: 'BCA', months: 120, basis: 'Every 10 years for residential buildings.', lastDone: '2022-11-30', nextDue: '2032-12-31', notes: '' },
      ],
    };
  }

  /* Two quarters of contributions for the five sample units: most are paid, one is part
     paid and one is well behind, so the arrears and voting screens have something to show. */
  function sampleInvoices() {
    const units = [['#02-14', 6], ['#04-22', 5], ['#07-08', 7], ['#11-03', 6], ['#12-17', 5]];
    const quarters = [['Q1 2025', '2025-01-01', '2025-01-31'], ['Q2 2025', '2025-04-01', '2025-05-01']];
    const paid = { 'Q1 2025': { '#11-03': 1500 }, 'Q2 2025': { '#04-22': 1000, '#11-03': 0 } };
    const out = [];
    quarters.forEach(([period, issued, due]) => units.forEach(([unit, share]) => {
      const mgmt = 110 * share * 3, sink = 30 * share * 3, gst = Math.round((mgmt + sink) * 9) / 100;
      const total = Math.round((mgmt + sink + gst) * 100) / 100;
      const p = paid[period][unit];
      out.push({ id: `lv-${period.replace(' ', '')}-${unit.replace(/[^0-9]/g, '')}`, no: `LV-${period.replace(' ', '-')}-${unit.replace(/[^0-9]/g, '')}`, unit, period, issued, due, mgmt, sink, gst, interest: 0, paid: p === undefined ? total : p });
    }));
    return out;
  }

  /* Set by the server's /assets/boot.js when this page is served by the ManAgeX server and
     someone is signed in. On the static demo (GitHub Pages) that file sets it to null and
     everything below falls back to this browser's own storage. */
  const BOOT = global.__MX_BOOT__ || null;
  const hasLocal = typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';

  function load() {
    if (BOOT) return BOOT.state;
    if (!hasLocal) return seed();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const fresh = seed();
        let migrated = false;
        Object.keys(fresh).forEach(key => {
          if (!(key in parsed)) { parsed[key] = fresh[key]; migrated = true; }
        });
        if (migrated) save(parsed);
        return parsed;
      }
    } catch (e) { /* corrupt, fall through to reseed */ }
    const s = seed();
    save(s);
    return s;
  }

  function save(state) {
    if (BOOT) return pushRemote();
    if (hasLocal) localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  let state = load();
  const listeners = [];
  const remoteListeners = [];
  let version = BOOT ? BOOT.version : 0;
  let rev = BOOT ? BOOT.rev : '';
  let saving = false, dirty = false;

  function say(msg, kind) {
    if (global.MXUtil && global.MXUtil.toast) global.MXUtil.toast(msg, kind || 'info');
  }
  function signedOut() { global.location.href = '/login.html'; }

  function adopt(boot) {
    state = boot.state; version = boot.version; rev = boot.rev;
    BOOT.propertyId = boot.propertyId; BOOT.today = boot.today;
    remoteListeners.forEach(fn => { try { fn(state); } catch (e) { console.error(e); } });
  }

  /* One save in flight at a time; a change made meanwhile is sent straight after. The
     server refuses a save made against an older copy (409) and hands back the current one. */
  async function pushRemote() {
    if (saving) { dirty = true; return; }
    saving = true; dirty = false;
    try {
      const body = JSON.stringify({ propertyId: BOOT.propertyId, version, state });
      const res = await fetch('/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body, keepalive: body.length < 60000 });
      if (res.status === 401) return signedOut();
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.boot) {
        dirty = false;
        adopt(data.boot);
        say('Someone else changed this a moment ago, so your last change was not saved. Please do it again.', 'error');
      } else if (res.ok) { version = data.version; rev = data.rev; }
      else say(data.message || 'Could not save. Check your connection and try again.', 'error');
    } catch (e) {
      say('Could not save. Check your connection and try again.', 'error');
    } finally {
      saving = false;
      if (dirty) pushRemote();
    }
  }

  async function refresh(force) {
    if (!BOOT || saving || dirty) return;
    try {
      const res = await fetch('/api/state' + (force ? '' : '?rev=' + encodeURIComponent(rev)));
      if (res.status === 401 || res.status === 403) return signedOut();
      const data = await res.json();
      if (data.changed && !saving && !dirty) adopt(data.boot);
    } catch (e) { /* offline for a moment; the next round will catch up */ }
  }

  async function api(method, path, body) {
    const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    if (res.status === 401) { signedOut(); throw new Error('Please sign in again.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || 'That did not work. Please try again.');
    return data;
  }

  if (BOOT && typeof document !== 'undefined') {
    setInterval(() => { if (!document.hidden) refresh(); }, 6000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  }

  const Store = {
    remote: !!BOOT,
    user: BOOT ? BOOT.user : null,
    seed,
    get() { return state; },
    set(mutatorFn) {
      mutatorFn(state);
      save(state);
      listeners.forEach(fn => { try { fn(state); } catch (e) { console.error(e); } });
    },
    subscribe(fn) { listeners.push(fn); },
    /* Called when data changed by someone else arrives from the server. */
    onRemoteChange(fn) { remoteListeners.push(fn); },
    refresh() { return refresh(true); },
    api,
    /* The static demo's sample data is written around this fixed day; on the server, today is today. */
    today() { return BOOT ? BOOT.today : '2025-06-24'; },
    resetDemoData() {
      if (BOOT) return;
      state = seed();
      save(state);
      localStorage.removeItem(CUR_USER_KEY);
      listeners.forEach(fn => { try { fn(state); } catch (e) { console.error(e); } });
    },
    uid(prefix) {
      return prefix + '_' + Math.random().toString(36).slice(2, 9);
    },
    currentUser() {
      if (BOOT) return 'user_' + BOOT.user.id;
      return localStorage.getItem(CUR_USER_KEY) || 'resident_02-14';
    },
  };

  global.MX = Store;
})(typeof window !== 'undefined' ? window : globalThis);
