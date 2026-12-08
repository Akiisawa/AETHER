import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus, UserPlus, Users } from 'lucide-react';
import { Badge, Button, Card, Input, Modal, Select } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';

interface TeamRow {
  id: string;
  code: string;
  name: string;
  departmentName: string | null;
  supervisorName: string | null;
  siteLocation: string | null;
  members: Array<{ id: string; employeeId: string; registrationNumber: string; fullName: string; positionTitle: string | null; roleInTeam: string }>;
}

export function HrTeamsPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [teamOpen, setTeamOpen] = useState(false);
  const [memberTeam, setMemberTeam] = useState<TeamRow | null>(null);

  const [teamForm, setTeamForm] = useState({ code: '', name: '', supervisorEmployeeId: '', siteLocation: '' });
  const [memberForm, setMemberForm] = useState({ employeeId: '', roleInTeam: 'Membro Operacional' });

  const teamsQuery = useQuery({
    queryKey: ['hr-teams', activeCompanyId],
    queryFn: () => apiFetch<TeamRow[]>(`/api/v1/hr/teams?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const empsQuery = useQuery({
    queryKey: ['hr-directory-for-teams', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; employeeCode: string; fullName: string }>>(`/api/v1/hr/directory?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const createTeamMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/hr/teams', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          code: teamForm.code,
          name: teamForm.name,
          supervisorEmployeeId: teamForm.supervisorEmployeeId || null,
          siteLocation: teamForm.siteLocation || null,
        },
      }),
    onSuccess: () => {
      setTeamOpen(false);
      setTeamForm({ code: '', name: '', supervisorEmployeeId: '', siteLocation: '' });
      void queryClient.invalidateQueries({ queryKey: ['hr-teams'] });
      notify({ tone: 'success', title: 'Equipe operacional criada' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const addMemberMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/hr/teams/${memberTeam!.id}/members`, {
        method: 'POST',
        body: { companyId: activeCompanyId, ...memberForm },
      }),
    onSuccess: () => {
      setMemberTeam(null);
      void queryClient.invalidateQueries({ queryKey: ['hr-teams'] });
      notify({ tone: 'success', title: 'Colaborador vinculado à equipe' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Equipes Operacionais e Organograma</h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Estrutura hierárquica de frentes de trabalho, liderança técnica, supervisão e lotação de colaboradores.
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={() => setTeamOpen(true)}>
          <Plus className="h-3.5 w-3.5" /> Nova Equipe
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {(teamsQuery.data ?? []).map((team) => (
          <Card key={team.id} className="p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#29292E] pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-[#A1A1AA]">{team.code}</span>
                  <h2 className="text-sm font-semibold text-[#FFFFFF]">{team.name}</h2>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#A1A1AA]">
                  {team.departmentName && <Badge variant="neutral"><Building2 className="h-3 w-3" /> {team.departmentName}</Badge>}
                  <span>Supervisor: <span className="text-[#F4F4F5]">{team.supervisorName ?? 'Não definido'}</span></span>
                  {team.siteLocation && <span>· {team.siteLocation}</span>}
                </div>
              </div>
              <Button variant="secondary" size="xs" onClick={() => setMemberTeam(team)}>
                <UserPlus className="h-3.5 w-3.5" /> Adicionar Membro
              </Button>
            </div>
            <div className="space-y-1.5">
              {team.members.length === 0 ? (
                <p className="text-xs text-[#71717A]">Nenhum integrante alocado ainda.</p>
              ) : (
                team.members.map((m) => (
                  <div key={m.id} className="flex items-center justify-between rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2 text-xs">
                    <div className="flex items-center gap-2">
                      <Users className="h-3.5 w-3.5 text-[#71717A]" />
                      <div>
                        <span className="font-medium text-[#F4F4F5]">{m.fullName}</span>
                        <span className="ml-2 font-mono text-[10px] text-[#71717A]">{m.registrationNumber}</span>
                        {m.positionTitle && <div className="text-[11px] text-[#71717A]">{m.positionTitle}</div>}
                      </div>
                    </div>
                    <Badge variant="accent">{m.roleInTeam}</Badge>
                  </div>
                ))
              )}
            </div>
          </Card>
        ))}
      </div>

      <Modal open={teamOpen} onOpenChange={setTeamOpen} title="Criar Equipe Operacional">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createTeamMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="text-xs text-[#A1A1AA]">Código *</label><Input required value={teamForm.code} onChange={(e) => setTeamForm({ ...teamForm, code: e.target.value })} placeholder="EQP-MONT-02" /></div>
            <div><label className="text-xs text-[#A1A1AA]">Local / Frente</label><Input value={teamForm.siteLocation} onChange={(e) => setTeamForm({ ...teamForm, siteLocation: e.target.value })} /></div>
          </div>
          <div><label className="text-xs text-[#A1A1AA]">Nome da Equipe *</label><Input required value={teamForm.name} onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })} /></div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Supervisor / Líder</label>
            <Select value={teamForm.supervisorEmployeeId} onChange={(e) => setTeamForm({ ...teamForm, supervisorEmployeeId: e.target.value })}>
              <option value="">Selecione...</option>
              {(empsQuery.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.employeeCode} — {e.fullName}</option>)}
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setTeamOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createTeamMut.isPending}>Criar Equipe</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(memberTeam)} onOpenChange={(o) => !o && setMemberTeam(null)} title={`Adicionar Membro — ${memberTeam?.name ?? ''}`}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); addMemberMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Colaborador *</label>
            <Select required value={memberForm.employeeId} onChange={(e) => setMemberForm({ ...memberForm, employeeId: e.target.value })}>
              <option value="">Selecione...</option>
              {(empsQuery.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.employeeCode} — {e.fullName}</option>)}
            </Select>
          </div>
          <div><label className="text-xs text-[#A1A1AA]">Papel na Equipe *</label><Input required value={memberForm.roleInTeam} onChange={(e) => setMemberForm({ ...memberForm, roleInTeam: e.target.value })} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setMemberTeam(null)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={addMemberMut.isPending}>Vincular</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
