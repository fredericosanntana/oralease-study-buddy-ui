-- Create enum types for task categories and statuses
CREATE TYPE public.task_category AS ENUM ('main_focus', 'other_tasks', 'micro_habits');
CREATE TYPE public.task_status AS ENUM ('pending', 'completed');

-- Create daily_intentions table to store daily user focus
CREATE TABLE public.daily_intentions (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  date DATE NOT NULL,
  config JSONB DEFAULT '{"main_focus": 3, "other_tasks": 3, "micro_habits": 3}',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  UNIQUE(user_id, date) -- Enforce one intention per user per day
);

-- Create tasks table to store individual tasks for each intention
CREATE TABLE public.tasks (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  intention_id UUID REFERENCES public.daily_intentions(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL,
  category task_category NOT NULL,
  status task_status NOT NULL DEFAULT 'pending',
  order_index INTEGER NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable Row Level Security (RLS) on new tables
ALTER TABLE public.daily_intentions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;

-- RLS policies for daily_intentions table
CREATE POLICY "Users can view their own daily intentions"
  ON public.daily_intentions
  FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can create their own daily intentions"
  ON public.daily_intentions
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own daily intentions"
  ON public.daily_intentions
  FOR UPDATE
  USING (auth.uid() = user_id);

CREATE POLICY "Users can delete their own daily intentions"
  ON public.daily_intentions
  FOR DELETE
  USING (auth.uid() = user_id);

-- RLS policies for tasks table
CREATE POLICY "Users can view tasks for their daily intentions"
  ON public.tasks
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.daily_intentions
      WHERE daily_intentions.id = tasks.intention_id
      AND daily_intentions.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can create tasks for their daily intentions"
  ON public.tasks
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.daily_intentions
      WHERE daily_intentions.id = tasks.intention_id
      AND daily_intentions.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can update tasks for their daily intentions"
  ON public.tasks
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.daily_intentions
      WHERE daily_intentions.id = tasks.intention_id
      AND daily_intentions.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete tasks for their daily intentions"
  ON public.tasks
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM public.daily_intentions
      WHERE daily_intentions.id = tasks.intention_id
      AND daily_intentions.user_id = auth.uid()
    )
  );

-- Create indexes for performance
CREATE INDEX idx_daily_intentions_user_id_date ON public.daily_intentions(user_id, date);
CREATE INDEX idx_tasks_intention_id ON public.tasks(intention_id);
CREATE INDEX idx_tasks_category ON public.tasks(category);
CREATE INDEX idx_tasks_status ON public.tasks(status);

-- Get the function to update the updated_at column
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ language 'plpgsql';

-- Create triggers to automatically update updated_at columns
CREATE TRIGGER update_daily_intentions_updated_at BEFORE UPDATE ON public.daily_intentions
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_tasks_updated_at BEFORE UPDATE ON public.tasks
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
