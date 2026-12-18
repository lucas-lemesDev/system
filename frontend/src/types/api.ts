export type UserRole = 'ADM' | 'PROFISSIONAL' | 'PACIENTE';
export type AppointmentStatus = 'AGENDADO' | 'CONFIRMADO' | 'REALIZADO' | 'CANCELADO';
export type PaymentMethod =
  | 'DINHEIRO'
  | 'PIX'
  | 'CARTAO_CREDITO'
  | 'CARTAO_DEBITO'
  | 'CONVENIO';
export type NotificationType =
  | 'NOVO_AGENDAMENTO'
  | 'CANCELAMENTO'
  | 'CONCLUIDO'
  | 'REAGENDAMENTO';

export interface AuthUser {
  id: string;
  nome: string;
  email: string | null;
  role: UserRole;
}

export interface LoginResponse {
  user: AuthUser;
}

export interface ServiceDTO {
  id: string;
  nome: string;
  duracao_minutos: number;
  preco_padrao: number;
  ativo: boolean;
}

export interface RoomDTO {
  id: string;
  nome: string;
  descricao: string | null;
  capacidade: number | null;
  ativa: boolean;
  criado_em: string;
}

export interface UserDTO {
  id: string;
  nome: string;
  email: string | null;
  cpf: string | null;
  telefone: string | null;
  especialidade: string | null;
  role: UserRole;
  ativo: boolean;
  criado_em: string;
  atualizado_em: string;
  servico_ids: string[];
  servicos: ServiceDTO[];
}

export interface FixedScheduleDTO {
  id: string;
  sala_id: string;
  profissional_id: string;
  servico_id: string;
  dia_semana: number;
  horario_inicio: string;
  horario_fim: string;
  capacidade_maxima: number;
  ativo: boolean;
  criado_em: string;
  sala: { id: string; nome: string; capacidade: number | null };
  profissional: { id: string; nome: string; especialidade: string | null };
  servico: { id: string; nome: string; duracao_minutos: number; preco_padrao: number };
}

export interface AppointmentParticipantDTO {
  agendamento_id: string;
  paciente_id: string;
  status: AppointmentStatus;
  token_confirmacao: string | null;
  criado_em: string;
  paciente: { id: string; nome: string; email: string | null; telefone: string | null };
}

export interface AppointmentPaymentSummaryDTO {
  id: string;
  paciente_id: string | null;
  valor_pago: number;
  metodo_pagamento: PaymentMethod;
  pago_em: string;
}

export interface AppointmentDTO {
  id: string | null;
  virtual: boolean;
  data_slot: string | null;
  horario_fixo_id: string | null;
  paciente_id: string | null;
  profissional_id: string;
  sala_id: string;
  servico_id: string;
  horario_inicio: string;
  horario_fim: string;
  status: AppointmentStatus;
  token_confirmacao: string | null;
  observacoes: string | null;
  criado_em: string | null;
  atualizado_em: string | null;
  capacidade_maxima: number | null;
  paciente: { id: string; nome: string; email: string | null; telefone: string | null } | null;
  profissional: { id: string; nome: string; especialidade: string | null };
  sala: { id: string; nome: string; capacidade: number | null };
  servico: { id: string; nome: string; duracao_minutos: number; preco_padrao: number };
  participantes: AppointmentParticipantDTO[];
  pagamentos: AppointmentPaymentSummaryDTO[];
}

export interface PublicConfirmPreviewDTO {
  tipo: 'INDIVIDUAL' | 'PARTICIPANTE';
  status: AppointmentStatus;
  agendamento_status?: AppointmentStatus;
  horario_inicio: string;
  horario_fim: string;
  sala_nome: string;
  servico_nome: string;
  profissional_nome: string;
  profissional_especialidade: string | null;
  paciente_primeiro_nome: string | null;
}

export interface NotificationDTO {
  id: string;
  destinatario_id: string;
  agendamento_id: string | null;
  tipo: NotificationType;
  mensagem: string;
  lida: boolean;
  criado_em: string;
}

export interface NotificationsResponseDTO {
  unread_count: number;
  notifications: NotificationDTO[];
}

export interface FinancialReportDTO {
  periodo: { data_inicio: string; data_fim: string };
  total_arrecadado: number;
  quantidade_pagamentos: number;
  por_metodo: Array<{
    metodo_pagamento: PaymentMethod;
    quantidade: number;
    total: number;
  }>;
  pagamentos: Array<{
    id: string;
    agendamento_id: string;
    paciente_id: string | null;
    paciente_nome: string | null;
    profissional_id: string;
    profissional_nome: string;
    servico_nome: string;
    sala_nome: string;
    valor_pago: number;
    metodo_pagamento: PaymentMethod;
    pago_em: string;
  }>;
}

export interface ProductivityReportDTO {
  periodo: { data_inicio: string; data_fim: string };
  profissionais: Array<{
    profissional_id: string;
    profissional_nome: string;
    especialidade: string | null;
    ativo: boolean;
    total_agendamentos: number;
    agendados: number;
    confirmados: number;
    realizados: number;
    cancelados: number;
    total_faturado: number;
  }>;
}

export interface RoomsReportDTO {
  periodo: { data_inicio: string; data_fim: string };
  salas: Array<{
    sala_id: string;
    sala_nome: string;
    capacidade: number | null;
    ativa: boolean;
    total_agendamentos: number;
    total_atendimentos_alunos: number;
    minutos_ocupados: number;
    minutos_disponiveis_referencia: number;
    taxa_ocupacao_percentual: number;
  }>;
}
