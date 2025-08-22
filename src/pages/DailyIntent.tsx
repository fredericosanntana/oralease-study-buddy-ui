import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Plus, Zap, List, Target, Trash, Loader2, Settings, Inbox, ChevronsUpDown, Pencil, Save } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
// NOTE: The following packages need to be installed for Drag and Drop to work:
// npm install @dnd-kit/core @dnd-kit/sortable
import { DndContext, useDraggable, useDroppable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';

// --- Type Definitions ---
type TaskCategory = 'main_focus' | 'other_tasks' | 'micro_habits';
type TaskStatus = 'pending' | 'completed';

interface Task {
  id: string;
  intention_id: string;
  title: string;
  category: TaskCategory;
  status: TaskStatus;
  order_index: number;
}

interface DailyIntention {
  id: string;
  user_id: string;
  date: string;
  config: {
    main_focus: number;
    other_tasks: number;
    micro_habits: number;
  };
  tasks: Task[];
  created_at: string;
}

interface Note {
  id: string;
  title: string;
}

// --- Helper Functions ---
const getTodayDateString = () => new Date().toISOString().split('T')[0];

const DailyIntent = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Component State
  const [newTasks, setNewTasks] = useState({ main_focus: "", other_tasks: "", micro_habits: "" });
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [slotConfig, setSlotConfig] = useState({ main_focus: 3, other_tasks: 3, micro_habits: 3 });
  const [uncompletedFromYesterday, setUncompletedFromYesterday] = useState<Task[]>([]);
  const [isSummaryOpen, setIsSummaryOpen] = useState(false);
  const [selectedTasksForMigration, setSelectedTasksForMigration] = useState<string[]>([]);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTaskTitle, setEditingTaskTitle] = useState("");

  const today = getTodayDateString();

  // --- Side Effects ---
  useEffect(() => {
    if (intention?.config) {
      setSlotConfig(intention.config);
    }
  }, [intention, isSettingsOpen]);

  // --- Queries ---
  const { data: intention, isLoading, isError } = useQuery<DailyIntention | null>({
    queryKey: ['dailyIntention', today],
    queryFn: async () => {
      const { data: existingIntention, error } = await supabase.from('daily_intentions').select('*, tasks(*)').eq('date', today).single();
      if (error && error.code !== 'PGRST116') throw new Error(error.message);
      if (existingIntention) {
        existingIntention.tasks.sort((a, b) => a.order_index - b.order_index);
        return existingIntention;
      }
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("User not authenticated.");
      const { data: newIntention, error: createError } = await supabase.from('daily_intentions').insert({ user_id: user.id, date: today }).select('*, tasks(*)').single();
      if (createError) throw new Error(createError.message);
      return newIntention ? { ...newIntention, tasks: [] } : null;
    },
    staleTime: 1000 * 60 * 5,
    refetchOnWindowFocus: false,
    onSuccess: (data) => {
      if (!data) return;
      const isNew = new Date().getTime() - new Date(data.created_at).getTime() < 5000;
      if (isNew) checkForLeftovers();
    }
  });

  const { data: inboxNotes, isLoading: isLoadingNotes } = useQuery<Note[]>({
    queryKey: ['inboxNotes'],
    queryFn: async () => {
      const { data, error } = await supabase.from('notes').select('id, title').order('created_at', { ascending: false });
      if (error) throw error;
      return data;
    }
  });

  const checkForLeftovers = async () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayDateString = yesterday.toISOString().split('T')[0];
    const { data: yesterdayIntention } = await supabase.from('daily_intentions').select('*, tasks(*)').eq('date', yesterdayDateString).single();
    if (yesterdayIntention?.tasks) {
      const leftovers = yesterdayIntention.tasks.filter(t => t.status === 'pending');
      if (leftovers.length > 0) {
        setUncompletedFromYesterday(leftovers);
        setIsSummaryOpen(true);
      }
    }
  };

  // --- Mutations ---
  const addTaskMutation = useMutation({ /* ... existing mutation ... */ });
  const updateTaskStatusMutation = useMutation({ /* ... existing mutation ... */ });
  const deleteTaskMutation = useMutation({ /* ... existing mutation ... */ });

  const updateIntentionConfigMutation = useMutation({
    mutationFn: async (newConfig: DailyIntention['config']) => {
      if (!intention) throw new Error("Intention not loaded.");
      const { error } = await supabase.from('daily_intentions').update({ config: newConfig }).eq('id', intention.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['dailyIntention', today] });
      setIsSettingsOpen(false);
      toast({ title: "Configurações salvas!" });
    },
    onError: (error: any) => toast({ title: "Erro", description: error.message, variant: "destructive" }),
  });

  const migrateTasksToTodayMutation = useMutation({
    mutationFn: async (tasksToMigrate: Task[]) => {
      if (!intention) throw new Error("Intention not loaded.");
      const newTasks = tasksToMigrate.map((task, index) => ({
        intention_id: intention.id,
        title: task.title,
        category: task.category,
        order_index: (intention.tasks.filter(t => t.category === task.category).length) + index,
      }));
      await supabase.from('tasks').insert(newTasks);
      await supabase.from('tasks').delete().in('id', tasksToMigrate.map(t => t.id));
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['dailyIntention', today] });
      setIsSummaryOpen(false);
      setSelectedTasksForMigration([]);
      toast({ title: "Tarefas migradas para hoje!" });
    },
    onError: (error: any) => toast({ title: "Erro", description: error.message, variant: "destructive" }),
  });

  const migrateTasksToInboxMutation = useMutation({
    mutationFn: async (tasksToMigrate: Task[]) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("User not found");
      const newNotes = tasksToMigrate.map(task => ({ user_id: user.id, title: task.title, content: `Migrated from Daily Intent on ${new Date().toLocaleDateString()}` }));
      await supabase.from('notes').insert(newNotes);
      await supabase.from('tasks').delete().in('id', tasksToMigrate.map(t => t.id));
    },
    onSuccess: () => {
      setIsSummaryOpen(false);
      setSelectedTasksForMigration([]);
      toast({ title: "Tarefas movidas para a caixa de entrada!" });
    },
    onError: (error: any) => toast({ title: "Erro", description: error.message, variant: "destructive" }),
  });

  const createTaskFromNoteMutation = useMutation({
    mutationFn: async ({ note, category }: { note: Note; category: TaskCategory }) => {
      if (!intention) throw new Error("Intention not loaded.");
      const order_index = intention.tasks.filter(t => t.category === category).length;
      const { data: newTask, error: createTaskError } = await supabase.from('tasks').insert({ intention_id: intention.id, title: note.title, category, order_index }).select().single();
      if (createTaskError) throw createTaskError;
      const { error: deleteNoteError } = await supabase.from('notes').delete().eq('id', note.id);
      if (deleteNoteError) console.error("Failed to delete note after migration:", deleteNoteError);
      return newTask;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['dailyIntention', today] });
      queryClient.invalidateQueries({ queryKey: ['inboxNotes'] });
      toast({ title: "Tarefa adicionada da caixa de entrada!" });
    },
    onError: (error: any) => toast({ title: "Erro", description: error.message, variant: "destructive" }),
  });

  const updateTaskTitleMutation = useMutation({
    mutationFn: async ({ taskId, newTitle }: { taskId: string; newTitle: string }) => {
      const { error } = await supabase.from('tasks').update({ title: newTitle }).eq('id', taskId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['dailyIntention', today] });
      setEditingTaskId(null);
      toast({ title: "Tarefa atualizada!" });
    },
    onError: (error: any) => toast({ title: "Erro", description: error.message, variant: "destructive" }),
  });

  // --- Event Handlers ---
  const handleInputChange = (category: TaskCategory, value: string) => setNewTasks(prev => ({ ...prev, [category]: value }));
  const handleAddTask = (category: TaskCategory) => {
    const title = newTasks[category].trim();
    if (title) addTaskMutation.mutate({ title, category, intentionId: intention!.id, order: 0 });
  };
  function handleDragEnd(event: any) {
    const { over, active } = event;
    if (over && active) {
      const note = inboxNotes?.find(n => n.id === active.id);
      if (note && ['main_focus', 'other_tasks', 'micro_habits'].includes(over.id)) {
        createTaskFromNoteMutation.mutate({ note, category: over.id as TaskCategory });
      }
    }
  }

  // --- Render Logic ---
  const renderTaskList = (category: TaskCategory) => {
    const tasks = intention?.tasks.filter(t => t.category === category) || [];
    const limit = intention?.config[category] || 3;
    const isFull = tasks.length >= limit;

    return (
      <div className="space-y-3">
        {/* Task List */}
        <div className="space-y-2">
          {tasks.map(task => (
            <div key={task.id} className="flex items-center gap-2 p-2 rounded-lg bg-white/50">
              <Checkbox
                id={`task-${task.id}`}
                checked={task.status === 'completed'}
                onCheckedChange={(checked) =>
                  updateTaskStatusMutation.mutate({
                    taskId: task.id,
                    status: checked ? 'completed' : 'pending',
                  })
                }
              />
              {editingTaskId === task.id ? (
                <div className="flex-1 flex gap-2">
                  <Input
                    value={editingTaskTitle}
                    onChange={(e) => setEditingTaskTitle(e.target.value)}
                    className="h-8"
                  />
                  <Button size="icon" className="h-8 w-8" onClick={() => updateTaskTitleMutation.mutate({ taskId: task.id, newTitle: editingTaskTitle })}>
                    <Save className="h-4 w-4" />
                  </Button>
                </div>
              ) : (
                <>
                  <label
                    htmlFor={`task-${task.id}`}
                    className={`flex-1 text-sm font-medium ${task.status === 'completed' ? 'line-through text-gray-400' : 'text-gray-800'}`}
                  >
                    {task.title}
                  </label>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-gray-400 hover:text-blue-500 hover:bg-blue-50"
                    onClick={() => {
                      setEditingTaskId(task.id);
                      setEditingTaskTitle(task.title);
                    }}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-gray-400 hover:text-red-500 hover:bg-red-50"
                    onClick={() => deleteTaskMutation.mutate(task.id)}
                  >
                    <Trash className="h-4 w-4" />
                  </Button>
                </>
              )}
            </div>
          ))}
        </div>

        {/* Empty State */}
        {tasks.length === 0 && (
          <div className="text-center text-gray-500 py-2">
            <p className="text-sm">Nenhuma tarefa aqui. Adicione uma!</p>
          </div>
        )}

        {/* Input Form */}
        <div className="flex items-center gap-2 pt-2">
          <Input
            placeholder={isFull ? `Limite de ${limit} tarefas atingido` : `Adicionar nova tarefa...`}
            value={newTasks[category]}
            onChange={(e) => handleInputChange(category, e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAddTask(category)}
            disabled={isFull || addTaskMutation.isPending}
            className="h-10 rounded-lg"
          />
          <Button
            size="icon"
            className="h-10 w-10 flex-shrink-0"
            onClick={() => handleAddTask(category)}
            disabled={isFull || !newTasks[category].trim() || addTaskMutation.isPending}
          >
            {addTaskMutation.isPending && addTaskMutation.variables?.category === category ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          </Button>
        </div>
      </div>
    );
  };
  if (isLoading) return <div className="p-4 flex justify-center"><Loader2 className="animate-spin" /></div>;
  if (isError) return <div className="p-4 text-red-500">Erro ao carregar dados.</div>;

  return (
    <DndContext onDragEnd={handleDragEnd}>
      <div className="min-h-screen bg-gradient-to-br from-purple-50 via-blue-50 to-green-50 p-4">
        <div className="max-w-2xl mx-auto space-y-6 pb-12">
          {/* Header */}
          <div className="flex items-center justify-between pt-8 pb-4">
            <div className="flex items-center"><Button variant="ghost" size="sm" onClick={() => navigate("/")} className="mr-2 p-2"><ArrowLeft className="h-4 w-4" /></Button><h1 className="text-2xl font-bold text-gray-800">Intenção Diária</h1></div>
            <Dialog open={isSettingsOpen} onOpenChange={setIsSettingsOpen}>
              <DialogTrigger asChild><Button variant="ghost" size="icon"><Settings className="h-5 w-5 text-gray-600" /></Button></DialogTrigger>
              <DialogContent className="sm:max-w-[425px]">
                <DialogHeader><DialogTitle>Personalizar Slots</DialogTitle><DialogDescription>Ajuste o número de tarefas para cada categoria.</DialogDescription></DialogHeader>
                <div className="grid gap-4 py-4">
                  <div className="grid grid-cols-4 items-center gap-4"><Label htmlFor="main_focus" className="text-right">Foco Principal</Label><Input id="main_focus" type="number" value={slotConfig.main_focus} onChange={(e) => setSlotConfig(prev => ({ ...prev, main_focus: Number(e.target.value) }))} className="col-span-3" /></div>
                  <div className="grid grid-cols-4 items-center gap-4"><Label htmlFor="other_tasks" className="text-right">Outras Tarefas</Label><Input id="other_tasks" type="number" value={slotConfig.other_tasks} onChange={(e) => setSlotConfig(prev => ({ ...prev, other_tasks: Number(e.target.value) }))} className="col-span-3" /></div>
                  <div className="grid grid-cols-4 items-center gap-4"><Label htmlFor="micro_habits" className="text-right">Micro-Hábitos</Label><Input id="micro_habits" type="number" value={slotConfig.micro_habits} onChange={(e) => setSlotConfig(prev => ({ ...prev, micro_habits: Number(e.target.value) }))} className="col-span-3" /></div>
                </div>
                <DialogFooter><Button type="submit" onClick={() => updateIntentionConfigMutation.mutate(slotConfig)} disabled={updateIntentionConfigMutation.isPending}>{updateIntentionConfigMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar</Button></DialogFooter>
              </DialogContent>
            </Dialog>
          </div>

          {/* Migration Dialog */}
          <Dialog open={isSummaryOpen} onOpenChange={setIsSummaryOpen}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader><DialogTitle>Tarefas de Ontem</DialogTitle><DialogDescription>Você tem {uncompletedFromYesterday.length} tarefas não concluídas de ontem. O que você gostaria de fazer?</DialogDescription></DialogHeader>
              <div className="space-y-2 py-4 max-h-60 overflow-y-auto">
                {uncompletedFromYesterday.map(task => (<div key={task.id} className="flex items-center gap-3"><Checkbox id={`migrate-${task.id}`} checked={selectedTasksForMigration.includes(task.id)} onCheckedChange={(checked) => setSelectedTasksForMigration(prev => checked ? [...prev, task.id] : prev.filter(id => id !== task.id))} /><label htmlFor={`migrate-${task.id}`} className="text-sm font-medium">{task.title}</label></div>))}
              </div>
              <DialogFooter className="sm:justify-between gap-2">
                <Button onClick={() => { const tasks = uncompletedFromYesterday.filter(t => selectedTasksForMigration.includes(t.id)); if (tasks.length > 0) migrateTasksToInboxMutation.mutate(tasks); }} disabled={selectedTasksForMigration.length === 0 || migrateTasksToInboxMutation.isPending} variant="secondary">Mover para Caixa de Entrada</Button>
                <Button onClick={() => { const tasks = uncompletedFromYesterday.filter(t => selectedTasksForMigration.includes(t.id)); if (tasks.length > 0) migrateTasksToTodayMutation.mutate(tasks); }} disabled={selectedTasksForMigration.length === 0 || migrateTasksToTodayMutation.isPending}>Mover para Hoje</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Inbox Section */}
          <Collapsible><CollapsibleTrigger asChild><Button variant="outline" className="w-full justify-between"><span className="flex items-center gap-2"><Inbox className="h-4 w-4" /> Caixa de Entrada</span><ChevronsUpDown className="h-4 w-4" /></Button></CollapsibleTrigger><CollapsibleContent className="mt-2 p-4 rounded-md border bg-white/80">{isLoadingNotes ? <p>Carregando...</p> : <div className="space-y-2">{inboxNotes?.map(note => <DraggableNoteItem key={note.id} note={note} />)}{inboxNotes?.length === 0 && <p className="text-sm text-gray-500">Caixa de entrada vazia.</p>}</div>}</CollapsibleContent></Collapsible>

          {/* Task Sections */}
          <div className="space-y-6">
            <DroppableCategory category="main_focus"><Card className="shadow-lg border-0 bg-white/80 backdrop-blur-sm"><CardHeader><CardTitle className="flex items-center text-lg"><Zap className="h-5 w-5 mr-2 text-yellow-500" />Foco Principal</CardTitle></CardHeader><CardContent>{renderTaskList('main_focus')}</CardContent></Card></DroppableCategory>
            <DroppableCategory category="other_tasks"><Card className="shadow-lg border-0 bg-white/80 backdrop-blur-sm"><CardHeader><CardTitle className="flex items-center text-lg"><List className="h-5 w-5 mr-2 text-blue-500" />Outras Tarefas</CardTitle></CardHeader><CardContent>{renderTaskList('other_tasks')}</CardContent></Card></DroppableCategory>
            <DroppableCategory category="micro_habits"><Card className="shadow-lg border-0 bg-white/80 backdrop-blur-sm"><CardHeader><CardTitle className="flex items-center text-lg"><Target className="h-5 w-5 mr-2 text-green-500" />Micro-Hábitos</CardTitle></CardHeader><CardContent>{renderTaskList('micro_habits')}</CardContent></Card></DroppableCategory>
          </div>
        </div>
      </div>
    </DndContext>
  );
};

function DraggableNoteItem({ note }: { note: Note }) {
  const {attributes, listeners, setNodeRef, transform} = useDraggable({ id: note.id });
  const style = { transform: CSS.Translate.toString(transform) };
  return <div ref={setNodeRef} style={style} {...listeners} {...attributes} className="p-2 bg-gray-100 rounded-md cursor-grab active:cursor-grabbing">{note.title}</div>;
}

function DroppableCategory({ category, children }: { category: TaskCategory, children: React.ReactNode }) {
  const {isOver, setNodeRef} = useDroppable({ id: category });
  return <div ref={setNodeRef} className={`p-1 rounded-lg transition-colors ${isOver ? 'bg-blue-100' : ''}`}>{children}</div>;
}

export default DailyIntent;
