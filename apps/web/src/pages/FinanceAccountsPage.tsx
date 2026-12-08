import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Landmark, Plus } from 'lucide-react';
import { Badge, Button, Card, formatCurrencyBrl, Input, Modal, Select } from '@aether/ui';
import { apiFetch } from '../lib/api';
import { useSessionStore } from '../store/session.store';

interface BankAccount {
  id: string;
  code: string;
  name: string;
  bankName: string;
  agency: string | null;
  accountNumber: string | null;
  currentBalance: string;
  isActive: boolean;
}

export function FinanceAccountsPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [transferOpen, setTransferOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  const [transferForm, setTransferForm] = useState({
    fromAccountId: '',
    toAccountId: '',
    amount: '15000.00',
    description: 'Transferência entre contas de tesouraria',
  });

  const [newAcc, setNewAcc] = useState({
    code: '',
    name: '',
    bankName: '',
    agency: '',
    accountNumber: '',
    openingBalance: '0.00',
  });

  const banksQuery = useQuery({
    queryKey: ['finance-banks', activeCompanyId],
    queryFn: () => apiFetch<BankAccount[]>(`/api/v1/finance/bank-accounts?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const transferMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/finance/transfers', {
        method: 'POST',
        body: { companyId: activeCompanyId, ...transferForm },
      }),
    onSuccess: () => {
      setTransferOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['finance-banks'] });
      notify({ tone: 'success', title: 'Transferência bancária concluída atomicamente' });
    },
    onError: (err) => notify({ tone: 'error', title: 'Erro na transferência', description: err instanceof Error ? err.message : '' }),
  });

  const createAccMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/finance/bank-accounts', {
        method: 'POST',
        body: { companyId: activeCompanyId, ...newAcc },
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setNewAcc({ code: '', name: '', bankName: '', agency: '', accountNumber: '', openingBalance: '0.00' });
      void queryClient.invalidateQueries({ queryKey: ['finance-banks'] });
      notify({ tone: 'success', title: 'Conta bancária cadastrada' });
    },
  });

  const accounts = banksQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#FFFFFF]">Contas Bancárias & Tesouraria</h1>
          <p className="text-xs text-[#A1A1AA]">
            Saldos atualizados em tempo real via livro razão imutável (`finance.ledger_entries`).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setTransferOpen(true)} disabled={accounts.length < 2}>
            <ArrowLeftRight className="h-4 w-4" />
            Transferir entre Contas
          </Button>
          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            Nova Conta
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {accounts.map((acc) => (
          <Card key={acc.id} className="p-5 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Landmark className="h-4 w-4 text-[#A1A1AA]" />
                  <span className="font-mono text-xs text-[#A1A1AA]">{acc.code}</span>
                </div>
                <Badge variant={acc.isActive ? 'success' : 'neutral'}>
                  {acc.isActive ? 'Ativa' : 'Inativa'}
                </Badge>
              </div>
              <h2 className="mt-2 text-sm font-semibold text-[#FFFFFF]">{acc.name}</h2>
              <p className="text-xs text-[#71717A]">
                {acc.bankName} · Ag {acc.agency ?? '—'} · CC {acc.accountNumber ?? '—'}
              </p>
            </div>
            <div className="border-t border-[#29292E] pt-3">
              <div className="text-[11px] text-[#71717A]">Saldo Disponível</div>
              <div className="mt-1 tabular-nums text-2xl font-semibold text-[#FFFFFF]">
                {formatCurrencyBrl(acc.currentBalance)}
              </div>
            </div>
          </Card>
        ))}
      </div>

      <Modal open={transferOpen} onOpenChange={setTransferOpen} title="Transferência Bancária Atômica">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            transferMutation.mutate();
          }}
          className="space-y-3"
        >
          <div>
            <label className="text-xs text-[#A1A1AA]">Conta de Origem *</label>
            <Select required value={transferForm.fromAccountId} onChange={(e) => setTransferForm({ ...transferForm, fromAccountId: e.target.value })}>
              <option value="">Selecione...</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Conta de Destino *</label>
            <Select required value={transferForm.toAccountId} onChange={(e) => setTransferForm({ ...transferForm, toAccountId: e.target.value })}>
              <option value="">Selecione...</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Valor (BRL) *</label>
            <Input required value={transferForm.amount} onChange={(e) => setTransferForm({ ...transferForm, amount: e.target.value })} />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Descrição *</label>
            <Input required value={transferForm.description} onChange={(e) => setTransferForm({ ...transferForm, description: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setTransferOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={transferMutation.isPending}>Executar Transferência</Button>
          </div>
        </form>
      </Modal>

      <Modal open={createOpen} onOpenChange={setCreateOpen} title="Cadastrar Conta Bancária">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createAccMutation.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-[#A1A1AA]">Código *</label>
              <Input required value={newAcc.code} onChange={(e) => setNewAcc({ ...newAcc, code: e.target.value })} placeholder="SANT-01" />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Banco *</label>
              <Input required value={newAcc.bankName} onChange={(e) => setNewAcc({ ...newAcc, bankName: e.target.value })} placeholder="Santander" />
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Nome da Conta *</label>
            <Input required value={newAcc.name} onChange={(e) => setNewAcc({ ...newAcc, name: e.target.value })} />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Saldo Inicial (BRL)</label>
            <Input value={newAcc.openingBalance} onChange={(e) => setNewAcc({ ...newAcc, openingBalance: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createAccMutation.isPending}>Salvar</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
