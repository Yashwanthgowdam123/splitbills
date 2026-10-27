import { CreditCard, Person, Transaction, UploadedBill } from '../types';
import { getSupabaseClient } from './supabase';

const CARDS_STORAGE_KEY = 'cardsplit_cards_data';
const PEOPLE_STORAGE_KEY = 'cardsplit_people_data';
const BILLS_STORAGE_KEY = 'cardsplit_bills_data';
const TRANSACTIONS_STORAGE_KEY = 'cardsplit_transactions_data';

// Default initial data for personal credit card tracking
const DEFAULT_CARDS: CreditCard[] = [
  {
    id: 'card-1',
    issuer: 'HDFC',
    card_name: 'Millennia',
    network: 'Visa',
    bill_due_date: '11 Nov 2026',
    statement_date: '20 Oct 2026',
    last_4_digits: '4821',
    created_at: new Date().toISOString(),
  },
  {
    id: 'card-2',
    issuer: 'ICICI',
    card_name: 'Coral',
    network: 'MasterCard',
    bill_due_date: '07 Nov 2026',
    statement_date: '18 Oct 2026',
    last_4_digits: '9012',
    created_at: new Date().toISOString(),
  },
  {
    id: 'card-3',
    issuer: 'Axis',
    card_name: 'Ace',
    network: 'Visa',
    bill_due_date: '15 Nov 2026',
    statement_date: '25 Oct 2026',
    last_4_digits: '3340',
    created_at: new Date().toISOString(),
  },
];

const DEFAULT_PEOPLE: Person[] = [
  {
    id: 'person-1',
    name: 'Rahul Sharma',
    phone: '+91 98765 43210',
    notes: 'Roommate - Utility & groceries share',
    created_at: new Date().toISOString(),
  },
  {
    id: 'person-2',
    name: 'Priya Patel',
    phone: '+91 98123 45678',
    notes: 'Colleague - Shared food deliveries & cab bills',
    created_at: new Date().toISOString(),
  },
  {
    id: 'person-3',
    name: 'Amit Verma',
    phone: '+91 99887 76655',
    notes: 'Travel trip companion',
    created_at: new Date().toISOString(),
  },
];

// Helper to generate UUID
export function generateId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'id-' + Math.random().toString(36).substring(2, 11) + '-' + Date.now();
}

/* ========================================================
   LOCAL STORAGE HELPERS
======================================================== */
function getLocal<T>(key: string, defaultValue: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return defaultValue;
    return JSON.parse(raw);
  } catch (e) {
    console.error(`Failed to read from localStorage key ${key}`, e);
    return defaultValue;
  }
}

function setLocal<T>(key: string, data: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (e) {
    console.error(`Failed to save to localStorage key ${key}`, e);
  }
}

/* ========================================================
   CREDIT CARDS REPOSITORY
======================================================== */
export async function fetchCards(): Promise<CreditCard[]> {
  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('cards')
        .select('*')
        .order('created_at', { ascending: true });
      if (!error && data && data.length > 0) {
        setLocal(CARDS_STORAGE_KEY, data);
        return data;
      }
    } catch (err) {
      console.warn('Supabase fetchCards error, falling back to local storage', err);
    }
  }

  const local = getLocal<CreditCard[]>(CARDS_STORAGE_KEY, []);
  if (local.length === 0) {
    setLocal(CARDS_STORAGE_KEY, DEFAULT_CARDS);
    return DEFAULT_CARDS;
  }
  return local;
}

export async function saveCard(card: Omit<CreditCard, 'id' | 'created_at'> & { id?: string }): Promise<CreditCard> {
  const cards = await fetchCards();
  const isEditing = Boolean(card.id);
  const targetId = card.id || generateId();
  const now = new Date().toISOString();

  // Validate duplicate
  const duplicate = cards.find(
    (c) =>
      c.id !== targetId &&
      c.issuer.trim().toLowerCase() === card.issuer.trim().toLowerCase() &&
      c.card_name.trim().toLowerCase() === card.card_name.trim().toLowerCase()
  );
  if (duplicate) {
    throw new Error(`A card with issuer "${card.issuer}" and name "${card.card_name}" already exists.`);
  }

  const newCard: CreditCard = {
    id: targetId,
    issuer: card.issuer.trim(),
    card_name: card.card_name.trim(),
    network: card.network,
    bill_due_date: card.bill_due_date.trim(),
    statement_date: card.statement_date.trim(),
    last_4_digits: card.last_4_digits?.trim() || undefined,
    created_at: isEditing ? (cards.find((c) => c.id === targetId)?.created_at || now) : now,
    updated_at: now,
  };

  const updatedList = isEditing
    ? cards.map((c) => (c.id === targetId ? newCard : c))
    : [...cards, newCard];

  setLocal(CARDS_STORAGE_KEY, updatedList);

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('cards').upsert([newCard]);
    } catch (err) {
      console.error('Supabase saveCard error:', err);
    }
  }

  return newCard;
}

export async function deleteCard(cardId: string): Promise<void> {
  const cards = await fetchCards();
  const filtered = cards.filter((c) => c.id !== cardId);
  setLocal(CARDS_STORAGE_KEY, filtered);

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('cards').delete().eq('id', cardId);
    } catch (err) {
      console.error('Supabase deleteCard error:', err);
    }
  }
}

/* ========================================================
   PEOPLE REPOSITORY
======================================================== */
export async function fetchPeople(): Promise<Person[]> {
  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('people')
        .select('*')
        .order('name', { ascending: true });
      if (!error && data && data.length > 0) {
        setLocal(PEOPLE_STORAGE_KEY, data);
        return data;
      }
    } catch (err) {
      console.warn('Supabase fetchPeople error, falling back to local storage', err);
    }
  }

  const local = getLocal<Person[]>(PEOPLE_STORAGE_KEY, []);
  if (local.length === 0) {
    setLocal(PEOPLE_STORAGE_KEY, DEFAULT_PEOPLE);
    return DEFAULT_PEOPLE;
  }
  return local;
}

export async function savePerson(person: Omit<Person, 'id' | 'created_at'> & { id?: string }): Promise<Person> {
  const people = await fetchPeople();
  const isEditing = Boolean(person.id);
  const targetId = person.id || generateId();
  const now = new Date().toISOString();

  // Validate duplicate name
  const duplicate = people.find(
    (p) => p.id !== targetId && p.name.trim().toLowerCase() === person.name.trim().toLowerCase()
  );
  if (duplicate) {
    throw new Error(`Person with name "${person.name}" already exists.`);
  }

  const newPerson: Person = {
    id: targetId,
    name: person.name.trim(),
    phone: person.phone?.trim() || undefined,
    notes: person.notes?.trim() || undefined,
    created_at: isEditing ? (people.find((p) => p.id === targetId)?.created_at || now) : now,
    updated_at: now,
  };

  const updatedList = isEditing
    ? people.map((p) => (p.id === targetId ? newPerson : p))
    : [...people, newPerson];

  setLocal(PEOPLE_STORAGE_KEY, updatedList);

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('people').upsert([newPerson]);
    } catch (err) {
      console.error('Supabase savePerson error:', err);
    }
  }

  return newPerson;
}

export async function deletePerson(personId: string): Promise<void> {
  const people = await fetchPeople();
  const filtered = people.filter((p) => p.id !== personId);
  setLocal(PEOPLE_STORAGE_KEY, filtered);

  // Also remove assignment from transactions assigned to this person
  const transactions = await fetchTransactions();
  let updatedAny = false;
  const updatedTx = transactions.map((tx) => {
    if (tx.cost_to_person_id === personId) {
      updatedAny = true;
      return { ...tx, cost_to_person_id: null, cost_to_person_name: null };
    }
    return tx;
  });
  if (updatedAny) {
    setLocal(TRANSACTIONS_STORAGE_KEY, updatedTx);
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('people').delete().eq('id', personId);
    } catch (err) {
      console.error('Supabase deletePerson error:', err);
    }
  }
}

/* ========================================================
   UPLOADED BILLS REPOSITORY
======================================================== */
export async function fetchUploadedBills(): Promise<UploadedBill[]> {
  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('uploaded_bills')
        .select('*')
        .order('uploaded_at', { ascending: false });
      if (!error && data) {
        setLocal(BILLS_STORAGE_KEY, data);
        return data;
      }
    } catch (err) {
      console.warn('Supabase fetchUploadedBills error, fallback to local', err);
    }
  }
  return getLocal<UploadedBill[]>(BILLS_STORAGE_KEY, []);
}

export async function saveUploadedBill(bill: UploadedBill): Promise<void> {
  const bills = await fetchUploadedBills();
  const updated = [bill, ...bills.filter((b) => b.id !== bill.id)];
  setLocal(BILLS_STORAGE_KEY, updated);

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('uploaded_bills').upsert([bill]);
    } catch (err) {
      console.error('Supabase saveUploadedBill error:', err);
    }
  }
}

export async function deleteUploadedBill(billId: string): Promise<void> {
  const bills = await fetchUploadedBills();
  setLocal(BILLS_STORAGE_KEY, bills.filter((b) => b.id !== billId));

  // Also delete associated transactions
  const txs = await fetchTransactions();
  const remainingTxs = txs.filter((t) => t.bill_id !== billId);
  setLocal(TRANSACTIONS_STORAGE_KEY, remainingTxs);

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('uploaded_bills').delete().eq('id', billId);
    } catch (err) {
      console.error('Supabase deleteUploadedBill error:', err);
    }
  }
}

/* ========================================================
   TRANSACTIONS REPOSITORY
======================================================== */
export async function fetchTransactions(): Promise<Transaction[]> {
  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      // Query transactions and joined assignments if available
      const { data: txData, error: txError } = await supabase
        .from('transactions')
        .select('*')
        .order('date', { ascending: false });

      if (!txError && txData) {
        // Query assignments
        const { data: assignData } = await supabase
          .from('transaction_assignments')
          .select('transaction_id, person_id');

        const assignMap = new Map<string, string>();
        if (assignData) {
          assignData.forEach((a: any) => assignMap.set(a.transaction_id, a.person_id));
        }

        const people = await fetchPeople();
        const peopleMap = new Map<string, string>();
        people.forEach((p) => peopleMap.set(p.id, p.name));

        const mapped: Transaction[] = txData.map((t: any) => {
          const personId = assignMap.get(t.id) || t.cost_to_person_id || null;
          return {
            id: t.id,
            bill_id: t.bill_id,
            card_id: t.card_id,
            card_name: t.card_name,
            date: t.date,
            description: t.description,
            amount: Number(t.amount),
            cost_to_person_id: personId,
            cost_to_person_name: personId ? peopleMap.get(personId) || null : null,
            created_at: t.created_at,
          };
        });

        setLocal(TRANSACTIONS_STORAGE_KEY, mapped);
        return mapped;
      }
    } catch (err) {
      console.warn('Supabase fetchTransactions error, falling back to local', err);
    }
  }

  return getLocal<Transaction[]>(TRANSACTIONS_STORAGE_KEY, []);
}

export async function saveTransactionsBatch(newTransactions: Transaction[]): Promise<void> {
  const current = await fetchTransactions();
  // Append or replace
  const existingMap = new Map(current.map((t) => [t.id, t]));
  newTransactions.forEach((t) => existingMap.set(t.id, t));
  const merged = Array.from(existingMap.values());
  setLocal(TRANSACTIONS_STORAGE_KEY, merged);

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const records = newTransactions.map((t) => ({
        id: t.id,
        bill_id: t.bill_id || null,
        card_id: t.card_id,
        card_name: t.card_name,
        date: t.date,
        description: t.description,
        amount: t.amount,
        created_at: t.created_at,
      }));
      await supabase.from('transactions').upsert(records);

      // Save assignments
      const assignments = newTransactions
        .filter((t) => t.cost_to_person_id)
        .map((t) => ({
          transaction_id: t.id,
          person_id: t.cost_to_person_id,
          assigned_at: new Date().toISOString(),
        }));
      if (assignments.length > 0) {
        await supabase.from('transaction_assignments').upsert(assignments);
      }
    } catch (err) {
      console.error('Supabase saveTransactionsBatch error:', err);
    }
  }
}

export async function updateTransactionAssignment(
  transactionId: string,
  personId: string | null,
  personName: string | null
): Promise<void> {
  const transactions = await fetchTransactions();
  const updated = transactions.map((t) =>
    t.id === transactionId
      ? { ...t, cost_to_person_id: personId, cost_to_person_name: personName }
      : t
  );
  setLocal(TRANSACTIONS_STORAGE_KEY, updated);

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      if (personId) {
        await supabase.from('transaction_assignments').upsert([
          {
            transaction_id: transactionId,
            person_id: personId,
            assigned_at: new Date().toISOString(),
          },
        ]);
      } else {
        await supabase
          .from('transaction_assignments')
          .delete()
          .eq('transaction_id', transactionId);
      }
    } catch (err) {
      console.error('Supabase updateTransactionAssignment error:', err);
    }
  }
}

export async function deleteTransaction(transactionId: string): Promise<void> {
  const transactions = await fetchTransactions();
  const filtered = transactions.filter((t) => t.id !== transactionId);
  setLocal(TRANSACTIONS_STORAGE_KEY, filtered);

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('transactions').delete().eq('id', transactionId);
    } catch (err) {
      console.error('Supabase deleteTransaction error:', err);
    }
  }
}

export async function clearAllTransactions(): Promise<void> {
  setLocal(TRANSACTIONS_STORAGE_KEY, []);
  setLocal(BILLS_STORAGE_KEY, []);

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('transaction_assignments').delete().neq('id', '00000000-0000-0000-0000-000000000000');
      await supabase.from('transactions').delete().neq('id', '00000000-0000-0000-0000-000000000000');
      await supabase.from('uploaded_bills').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    } catch (err) {
      console.error('Supabase clearAllTransactions error:', err);
    }
  }
}

/* ========================================================
   SEED SAMPLE TRANSACTIONS
======================================================== */
export async function seedSampleTransactions(): Promise<Transaction[]> {
  const cards = await fetchCards();
  const people = await fetchPeople();

  const hdfc = cards.find((c) => c.issuer === 'HDFC') || cards[0];
  const icici = cards.find((c) => c.issuer === 'ICICI') || cards[1] || cards[0];
  const axis = cards.find((c) => c.issuer === 'Axis') || cards[2] || cards[0];

  const rahul = people.find((p) => p.name.includes('Rahul')) || people[0];
  const priya = people.find((p) => p.name.includes('Priya')) || people[1];
  const amit = people.find((p) => p.name.includes('Amit')) || people[2];

  const sampleTxs: Transaction[] = [
    {
      id: generateId(),
      card_id: hdfc.id,
      card_name: `${hdfc.issuer} ${hdfc.card_name}`,
      date: '14 Oct 2026',
      description: 'SWIGGY BANGALORE IN',
      amount: 1420.50,
      cost_to_person_id: rahul ? rahul.id : null,
      cost_to_person_name: rahul ? rahul.name : null,
      created_at: new Date().toISOString(),
    },
    {
      id: generateId(),
      card_id: hdfc.id,
      card_name: `${hdfc.issuer} ${hdfc.card_name}`,
      date: '16 Oct 2026',
      description: 'AMAZON PAY INDIA MUMBAI',
      amount: 18580.00,
      cost_to_person_id: rahul ? rahul.id : null,
      cost_to_person_name: rahul ? rahul.name : null,
      created_at: new Date().toISOString(),
    },
    {
      id: generateId(),
      card_id: hdfc.id,
      card_name: `${hdfc.issuer} ${hdfc.card_name}`,
      date: '17 Oct 2026',
      description: 'BLINKIT GROCERIES NEW DELHI',
      amount: 2340.00,
      cost_to_person_id: priya ? priya.id : null,
      cost_to_person_name: priya ? priya.name : null,
      created_at: new Date().toISOString(),
    },
    {
      id: generateId(),
      card_id: icici.id,
      card_name: `${icici.issuer} ${icici.card_name}`,
      date: '08 Oct 2026',
      description: 'ZOMATO ONLINE GURGAON',
      amount: 1250.00,
      cost_to_person_id: rahul ? rahul.id : null,
      cost_to_person_name: rahul ? rahul.name : null,
      created_at: new Date().toISOString(),
    },
    {
      id: generateId(),
      card_id: icici.id,
      card_name: `${icici.issuer} ${icici.card_name}`,
      date: '11 Oct 2026',
      description: 'MAKEMYTRIP FLIGHT BOOKING',
      amount: 22327.00,
      cost_to_person_id: rahul ? rahul.id : null,
      cost_to_person_name: rahul ? rahul.name : null,
      created_at: new Date().toISOString(),
    },
    {
      id: generateId(),
      card_id: axis.id,
      card_name: `${axis.issuer} ${axis.card_name}`,
      date: '19 Oct 2026',
      description: 'AIRBNB GOA RESORT STAY',
      amount: 8750.00,
      cost_to_person_id: amit ? amit.id : null,
      cost_to_person_name: amit ? amit.name : null,
      created_at: new Date().toISOString(),
    },
    {
      id: generateId(),
      card_id: axis.id,
      card_name: `${axis.issuer} ${axis.card_name}`,
      date: '21 Oct 2026',
      description: 'SHELL PETROL STATION BENGALURU',
      amount: 3200.00,
      cost_to_person_id: null,
      cost_to_person_name: null,
      created_at: new Date().toISOString(),
    },
  ];

  await saveTransactionsBatch(sampleTxs);
  return sampleTxs;
}

/* ========================================================
   BACKUP & RESTORE
======================================================== */
export async function exportAllData(): Promise<string> {
  const cards = await fetchCards();
  const people = await fetchPeople();
  const bills = await fetchUploadedBills();
  const transactions = await fetchTransactions();

  const exportPayload = {
    exportedAt: new Date().toISOString(),
    version: '1.0',
    data: {
      cards,
      people,
      bills,
      transactions,
    },
  };

  return JSON.stringify(exportPayload, null, 2);
}

export async function importData(jsonData: string): Promise<void> {
  const parsed = JSON.parse(jsonData);
  if (!parsed || !parsed.data) {
    throw new Error('Invalid backup file format.');
  }

  const { cards, people, bills, transactions } = parsed.data;

  if (Array.isArray(cards)) setLocal(CARDS_STORAGE_KEY, cards);
  if (Array.isArray(people)) setLocal(PEOPLE_STORAGE_KEY, people);
  if (Array.isArray(bills)) setLocal(BILLS_STORAGE_KEY, bills);
  if (Array.isArray(transactions)) setLocal(TRANSACTIONS_STORAGE_KEY, transactions);
}
