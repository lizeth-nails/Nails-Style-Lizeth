import { useState, useEffect, useCallback, useMemo } from 'react';
import { ActiveTab, Client, Appointment, SmartReminder } from './types/salon';
import { Header } from './components/Header';
import { BottomNav } from './components/BottomNav';
import { PinScreen } from './components/PinScreen';
import { AgendaScreen } from './components/AgendaScreen';
import { NuevaCitaScreen } from './components/NuevaCitaScreen';
import { AvisosScreen } from './components/AvisosScreen';
import { ClientesScreen } from './components/ClientesScreen';
import { WhatsAppPreviewModal } from './components/WhatsAppPreviewModal';
import { SupabaseModal } from './components/SupabaseModal';
import { SERVICES } from './lib/constants';
import {
  getClients,
  getAppointments,
  createAppointment,
  deleteAppointment,
  createOrUpdateClient,
  seedAllDataToSupabase
} from './lib/supabase';

const SENT_REMINDERS_STORAGE_KEY = 'nails_style_sent_reminders_v1';

function normalizeKey(text?: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizePhone(phone?: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function parseLocalDate(dateStr?: string): Date | null {
  if (!dateStr) return null;
  const clean = dateStr.trim().substring(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const [y, m, d] = clean.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }
  if (/^\d{2}-\d{2}-\d{4}$/.test(clean)) {
    const [d, m, y] = clean.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }
  return null;
}

function formatIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getCycleDaysForService(serviceName: string): number {
  const normalized = normalizeKey(serviceName);
  const exactMatch = SERVICES.find(
    (s) => normalizeKey(s.name) === normalized
  );
  if (exactMatch && exactMatch.reminderDays) return exactMatch.reminderDays;

  const partialMatch = SERVICES.find(
    (s) => {
      const sKey = normalizeKey(s.name);
      return normalized.includes(sKey) || sKey.includes(normalized);
    }
  );
  if (partialMatch && partialMatch.reminderDays) return partialMatch.reminderDays;

  if (normalized.includes('semipermanente pies')) return 30;
  if (normalized.includes('semipermanente') || normalized.includes('press on')) return 25;
  return 15;
}

export default function App() {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>('agenda');

  const [clients, setClients] = useState<Client[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [needsSqlInit, setNeedsSqlInit] = useState<boolean>(false);
  const [isAutoSeeding, setIsAutoSeeding] = useState<boolean>(false);
  const [selectedDateForNewAppt, setSelectedDateForNewAppt] = useState<string>('');

  const [sentReminderKeys, setSentReminderKeys] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(SENT_REMINDERS_STORAGE_KEY);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const [isSupabaseModalOpen, setIsSupabaseModalOpen] = useState<boolean>(false);
  const [whatsAppModal, setWhatsAppModal] = useState<{
    isOpen: boolean;
    clientName: string;
    clientPhone: string;
    defaultMessage: string;
    serviceName?: string;
  }>({
    isOpen: false,
    clientName: '',
    clientPhone: '',
    defaultMessage: '',
    serviceName: ''
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [clientRes, apptRes] = await Promise.all([
        getClients(),
        getAppointments()
      ]);

      if (clientRes.source === 'needs_sql' || apptRes.source === 'needs_sql') {
        setNeedsSqlInit(true);
      } else {
        setNeedsSqlInit(false);
      }

      setClients(clientRes.data);
      setAppointments(apptRes.data);
    } catch (e) {
      console.warn('Error cargando datos desde Supabase:', e);
      setNeedsSqlInit(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const reminders: SmartReminder[] = useMemo(() => {
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const msPerDay = 1000 * 60 * 60 * 24;

    // Agrupar citas válidas por teléfono (si existe) o por nombre normalizado
    const latestApptByPerson = new Map<string, { appt: Appointment; dateObj: Date }>();

    appointments.forEach((appt) => {
      if (appt.status === 'cancelled') return;
      const apptDate = parseLocalDate(appt.date);
      if (!apptDate) return;
      if (apptDate.getTime() > today.getTime()) return;

      const phoneKey = normalizePhone(appt.client_phone);
      const nameKey = normalizeKey(appt.client_name);
      const personKey = phoneKey ? `tel:${phoneKey}` : `name:${nameKey}`;
      if (!personKey || personKey === 'name:') return;

      const existing = latestApptByPerson.get(personKey);
      if (!existing || apptDate.getTime() >= existing.dateObj.getTime()) {
        latestApptByPerson.set(personKey, { appt, dateObj: apptDate });
      }
    });

    const generated: SmartReminder[] = [];

    latestApptByPerson.forEach(({ appt, dateObj }, personKey) => {
      const apptPhoneKey = normalizePhone(appt.client_phone);
      const apptNameKey = normalizeKey(appt.client_name);

      const clientRecord = clients.find((c) => {
        const cPhoneKey = normalizePhone(c.phone);
        const cNameKey = normalizeKey(c.name);
        return (
          c.id === appt.client_id ||
          (apptPhoneKey && cPhoneKey && apptPhoneKey === cPhoneKey) ||
          (apptNameKey && cNameKey && apptNameKey === cNameKey)
        );
      });

      let effectiveDateObj = dateObj;
      let effectiveServiceName = appt.service_name;

      const clientLastDate = parseLocalDate(clientRecord?.last_service_date);
      if (
        clientLastDate &&
        clientLastDate.getTime() <= today.getTime() &&
        clientLastDate.getTime() > effectiveDateObj.getTime()
      ) {
        effectiveDateObj = clientLastDate;
        if (clientRecord?.last_service_name) {
          effectiveServiceName = clientRecord.last_service_name;
        }
      }

      const phone = appt.client_phone || clientRecord?.phone || '';
      const gender = appt.client_gender || clientRecord?.gender || 'female';
      const avatar = clientRecord?.avatar_url || '';
      const cycleDays = getCycleDaysForService(effectiveServiceName);
      const daysElapsed = Math.max(
        0,
        Math.floor((today.getTime() - effectiveDateObj.getTime()) / msPerDay)
      );

      if (daysElapsed >= cycleDays - 1 && daysElapsed <= 90) {
        const targetDateObj = new Date(effectiveDateObj);
        targetDateObj.setDate(targetDateObj.getDate() + cycleDays);
        const apptIsoDate = formatIsoDate(effectiveDateObj);

        const displayClientName = appt.client_name || clientRecord?.name || 'Cliente';
        const firstName = displayClientName.split(' ')[0];
        const isOverdue = daysElapsed > cycleDays;

        const whatsappMessage =
          gender === 'female'
            ? `¡Hola ${firstName}! ✨ Te recordamos que han pasado ${daysElapsed} días desde tu servicio de ${effectiveServiceName}. ¡Es momento de consentir tus manos y pies en Nails & Style Lizeth Jhoana! 💅💖 ¿Te agendo tu cita?`
            : `¡Hola ${firstName}! ✨ Te escribimos de Nails & Style Lizeth Jhoana para recordarte que ya pasaron ${daysElapsed} días desde tu ${effectiveServiceName}. ¡Agenda tu turno para mantener el cuidado de tus uñas! 🧴👌`;

        generated.push({
          id: `rem-${personKey}-${apptIsoDate}`,
          client_id: clientRecord?.id || appt.client_id || appt.id,
          client_name: displayClientName,
          client_gender: gender,
          client_phone: phone,
          service_name: effectiveServiceName,
          cycle_days: cycleDays,
          days_elapsed: daysElapsed,
          is_urgent: isOverdue,
          appointment_date: apptIsoDate,
          target_date: formatIsoDate(targetDateObj),
          avatar_url: avatar,
          whatsapp_message: whatsappMessage
        });
      }
    });

    return generated.sort((a, b) => b.days_elapsed - a.days_elapsed);
  }, [appointments, clients]);

  const pendingRemindersCount = useMemo(() => {
    return reminders.filter((r) => !sentReminderKeys[r.id]).length;
  }, [reminders, sentReminderKeys]);

  const handleMarkReminderSent = useCallback((reminderId: string) => {
    setSentReminderKeys((prev) => {
      const updated = { ...prev, [reminderId]: true };
      try {
        localStorage.setItem(SENT_REMINDERS_STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // Ignorar errores de almacenamiento en modo privado
      }
      return updated;
    });
  }, []);

  const handleResetSentReminders = useCallback(() => {
    setSentReminderKeys({});
    try {
      localStorage.removeItem(SENT_REMINDERS_STORAGE_KEY);
    } catch {
      // Ignorar errores de almacenamiento
    }
  }, []);

  const handleQuickSeed = async () => {
    setIsAutoSeeding(true);
    const res = await seedAllDataToSupabase();
    setIsAutoSeeding(false);
    if (res.success) {
      setNeedsSqlInit(false);
      await loadData();
    } else {
      setIsSupabaseModalOpen(true);
    }
  };

  const handleSaveAppointment = async (
    apptData: Partial<Appointment>,
    newClientData?: Partial<Client>
  ) => {
    const clientPayload: Partial<Client> = newClientData
      ? { ...newClientData }
      : {
          name: apptData.client_name,
          gender: apptData.client_gender,
          phone: apptData.client_phone
        };

    if (clientPayload.name) {
      if (apptData.date) {
        clientPayload.last_service_date = apptData.date;
      }
      if (apptData.service_name) {
        clientPayload.last_service_name = apptData.service_name;
      }
      const savedClient = await createOrUpdateClient(clientPayload);
      setClients((prev) => [savedClient, ...prev.filter((c) => c.id !== savedClient.id)]);
      apptData.client_id = savedClient.id;
    }

    const created = await createAppointment(apptData);
    setAppointments((prev) => [...prev, created]);
    setActiveTab('agenda');
    return created;
  };

  const handleDeleteAppointment = async (id: string) => {
    const success = await deleteAppointment(id);
    if (success) {
      setAppointments((prev) => prev.filter((a) => a.id !== id));
    }
  };

  const handleSaveClient = async (clientData: Partial<Client>) => {
    const saved = await createOrUpdateClient(clientData);
    setClients((prev) => {
      const idx = prev.findIndex((c) => c.id === saved.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = saved;
        return copy;
      }
      return [saved, ...prev];
    });
    return saved;
  };

  const handleScheduleAppointmentForClient = () => {
    setActiveTab('nueva-cita');
  };

  const handleOpenWhatsAppModal = (
    clientName: string,
    phone: string,
    message: string,
    service?: string
  ) => {
    setWhatsAppModal({
      isOpen: true,
      clientName,
      clientPhone: phone,
      defaultMessage: message,
      serviceName: service
    });
  };

  if (!isAuthenticated) {
    return <PinScreen onUnlock={() => setIsAuthenticated(true)} />;
  }

  return (
    <div className="min-h-screen bg-[#fff8f8] text-[#23191d] flex flex-col font-sans selection:bg-[#ffd9e1] selection:text-[#a62c5a]">
      <div className="fixed -top-24 -left-20 w-80 h-80 bg-[#ffd9e1]/50 rounded-full blur-3xl pointer-events-none z-0" />
      <div className="fixed top-1/2 -right-24 w-80 h-80 bg-[#fec97b]/30 rounded-full blur-3xl pointer-events-none z-0" />
      <div className="fixed -bottom-24 left-1/4 w-96 h-96 bg-[#f6e3e9]/60 rounded-full blur-3xl pointer-events-none z-0" />

      <Header
        onOpenSupabaseConfig={() => setIsSupabaseModalOpen(true)}
        onLockPin={() => setIsAuthenticated(false)}
        pendingAlertsCount={pendingRemindersCount}
        onNavigateToAlerts={() => setActiveTab('recordatorios')}
      />

      <main className="flex-1 w-full pt-20 relative z-10">
        {needsSqlInit && (
          <div className="max-w-[430px] mx-auto px-4 pt-1 pb-2">
            <div className="bg-gradient-to-r from-[#fff0f3] to-[#fec97b]/40 border border-[#ffd9e1] rounded-3xl p-3.5 shadow-xs flex flex-col gap-2">
              <div className="flex items-start gap-2.5">
                <span className="material-symbols-outlined text-[#a62c5a] text-[20px] shrink-0 mt-0.5">
                  database
                </span>
                <div className="flex flex-col">
                  <span className="text-[12px] font-bold text-[#23191d]">
                    Supabase conectado: Tablas pendientes en tu base de datos
                  </span>
                  <p className="text-[11px] text-[#564146] mt-0.5 leading-snug">
                    Tu proyecto <code className="text-[#a62c5a] font-mono">oliuhwirfnfatpfjuoox</code> está enlazado. Ejecuta el script SQL en Supabase o inicializa las 6 tablas con 1 clic.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={isAutoSeeding}
                  onClick={handleQuickSeed}
                  className="flex-1 h-9 rounded-full bg-[#a62c5a] hover:bg-[#891345] text-white text-[11px] font-bold shadow-xs active:scale-95 transition-all flex items-center justify-center gap-1"
                >
                  <span className="material-symbols-outlined text-[15px]">bolt</span>
                  <span>{isAutoSeeding ? 'Sembrando...' : 'Sembrar en Supabase (1 Clic)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsSupabaseModalOpen(true)}
                  className="h-9 px-3 rounded-full bg-white border border-[#ffd9e1] text-[#7e5713] text-[11px] font-bold hover:bg-[#fff0f3] active:scale-95 transition-all flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-[14px]">code</span>
                  <span>Ver SQL</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {loading ? (
          <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3">
            <div className="w-12 h-12 rounded-full border-3 border-[#ffd9e1] border-t-[#a62c5a] animate-spin" />
            <p className="text-[13px] font-semibold text-[#897176]">
              Consultando base de datos Supabase...
            </p>
          </div>
        ) : (
          <>
            {activeTab === 'agenda' && (
              <AgendaScreen
                appointments={appointments}
                remindersCount={pendingRemindersCount}
                onOpenNewAppointment={(date?: string) => {
                  setSelectedDateForNewAppt(date || '');
                  setActiveTab('nueva-cita');
                }}
                onOpenWhatsAppModal={handleOpenWhatsAppModal}
                onDeleteAppointment={handleDeleteAppointment}
              />
            )}

            {activeTab === 'nueva-cita' && (
              <NuevaCitaScreen
                clients={clients}
                appointments={appointments}
                initialDate={selectedDateForNewAppt}
                onSaveAppointment={handleSaveAppointment}
                onCancel={() => setActiveTab('agenda')}
              />
            )}

            {activeTab === 'recordatorios' && (
              <AvisosScreen
                reminders={reminders}
                sentReminderKeys={sentReminderKeys}
                onMarkReminderSent={handleMarkReminderSent}
                onResetSentReminders={handleResetSentReminders}
                onOpenWhatsAppModal={handleOpenWhatsAppModal}
              />
            )}

            {activeTab === 'clientes' && (
              <ClientesScreen
                clients={clients}
                onSaveClient={handleSaveClient}
                onScheduleAppointmentForClient={handleScheduleAppointmentForClient}
                onOpenWhatsAppModal={handleOpenWhatsAppModal}
              />
            )}
          </>
        )}
      </main>

      <BottomNav
        activeTab={activeTab}
        onTabChange={(tab) => setActiveTab(tab)}
        pendingAlertsCount={pendingRemindersCount}
      />

      <WhatsAppPreviewModal
        isOpen={whatsAppModal.isOpen}
        onClose={() => setWhatsAppModal((prev) => ({ ...prev, isOpen: false }))}
        clientName={whatsAppModal.clientName}
        clientPhone={whatsAppModal.clientPhone}
        defaultMessage={whatsAppModal.defaultMessage}
        serviceName={whatsAppModal.serviceName}
      />

      <SupabaseModal
        isOpen={isSupabaseModalOpen}
        onClose={() => setIsSupabaseModalOpen(false)}
        onConfigChanged={loadData}
      />
    </div>
  );
}
