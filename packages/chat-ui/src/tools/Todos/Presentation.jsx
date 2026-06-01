import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, CheckCircle2, ChevronDown, ChevronRight, Circle, ListTodo } from 'lucide-react';
import { GradientSpinner } from '../../components/GradientSpinner';
function isCompleted(status) {
    return status === 'TODO_STATUS_COMPLETED' || status === 'completed';
}
function isCancelled(status) {
    return status === 'TODO_STATUS_CANCELLED' || status === 'cancelled';
}
function isInProgress(status) {
    return status === 'TODO_STATUS_IN_PROGRESS' || status === 'in_progress';
}
function TodoStatusIcon({ status }) {
    if (isCompleted(status)) {
        return <Check className="size-3 shrink-0 text-(--browser-chrome-icon)"/>;
    }
    if (isCancelled(status)) {
        return <Circle className="size-3 shrink-0 text-(--browser-chrome-icon) opacity-40"/>;
    }
    if (isInProgress(status)) {
        return <GradientSpinner size={12} className="shrink-0 text-(--browser-chrome-icon)"/>;
    }
    return <Circle className="size-3 shrink-0 text-(--browser-chrome-icon)"/>;
}
function TodoPopup({ todos, anchorRef }) {
    const [pos, setPos] = React.useState(null);
    React.useLayoutEffect(() => {
        if (!anchorRef.current)
            return;
        const rect = anchorRef.current.getBoundingClientRect();
        setPos({ top: rect.bottom + 4, left: rect.left });
    }, [anchorRef]);
    if (!pos)
        return null;
    return createPortal(<div className="fixed z-[9999] min-w-56 max-w-80 rounded-lg border border-(--chat-surface-border) bg-(--chat-surface-elevated) px-2 py-1.5 shadow-lg" style={{ top: pos.top, left: pos.left }}>
      {todos.map((todo) => (<div key={todo.id} className="flex items-start gap-1.5 py-0.5">
          <span className="mt-0.5">
            <TodoStatusIcon status={todo.status}/>
          </span>
          <span className={`text-xs text-(--browser-chrome-icon) ${isCancelled(todo.status) ? 'line-through' : ''}`}>
            {todo.content}
          </span>
        </div>))}
    </div>, document.body);
}
function TodosCreationView({ active, todos, totalCount }) {
    const [isHovered, setIsHovered] = React.useState(false);
    const [isExpanded, setIsExpanded] = React.useState(false);
    const inProgressTodo = todos.find((t) => isInProgress(t.status));
    const renderCountIcon = () => {
        if (isHovered && isExpanded) {
            return <ChevronDown className="size-3 shrink-0 text-(--browser-chrome-icon)"/>;
        }
        if (isHovered && !isExpanded) {
            return <ChevronRight className="size-3 shrink-0 text-(--browser-chrome-icon)"/>;
        }
        return <Circle className="size-3 shrink-0 text-(--browser-chrome-icon)"/>;
    };
    return (<div className="overflow-hidden rounded-lg border border-(--chat-surface-border) text-xs" onMouseEnter={() => setIsHovered(true)} onMouseLeave={() => setIsHovered(false)}>
      <div className="flex items-center gap-1.5 rounded-b-lg border-b border-(--chat-surface-border) px-2 py-1.5">
        {active ? (<GradientSpinner size={14} className="shrink-0 text-(--browser-chrome-icon)"/>) : (<ListTodo className="size-3.5 shrink-0 text-(--browser-chrome-icon)"/>)}
        <span className="font-medium text-(--browser-chrome-icon)">
          Todo
        </span>
      </div>

      <div className="flex cursor-pointer items-center gap-1.5 px-2 py-1" onClick={() => setIsExpanded(!isExpanded)}>
        {renderCountIcon()}
        <span className="text-(--browser-chrome-icon)">
          {totalCount} {totalCount === 1 ? 'todo' : 'todos'}
          {inProgressTodo ? ` · ${inProgressTodo.content}` : ''}
        </span>
      </div>

      {isExpanded && (<div className="px-2 pb-1">
          {todos.map((todo) => (<div key={todo.id} className="flex items-start gap-1.5 py-0.5">
              <span className="mt-0.5">
                <TodoStatusIcon status={todo.status}/>
              </span>
              <span className={`text-xs text-(--browser-chrome-icon) ${isCancelled(todo.status) ? 'line-through' : ''}`}>
                {todo.content}
              </span>
            </div>))}
        </div>)}
    </div>);
}
function TodosUpdateView({ todos, totalCount }) {
    const [showPopup, setShowPopup] = React.useState(false);
    const anchorRef = React.useRef(null);
    const completedCount = todos.filter((t) => isCompleted(t.status)).length;
    const inProgressTodo = todos.find((t) => isInProgress(t.status));
    const completedTodo = todos.find((t) => isCompleted(t.status));
    let prefix;
    let icon;
    let todoName;
    if (inProgressTodo) {
        prefix = 'Started to-do';
        icon = <CheckCircle2 className="size-3 shrink-0 text-(--browser-chrome-icon)"/>;
        todoName = inProgressTodo.content;
    }
    else if (completedTodo) {
        prefix = `Completed ${completedCount} of ${totalCount}`;
        icon = <CheckCircle2 className="size-3 shrink-0 text-(--browser-chrome-icon)"/>;
        todoName = completedTodo.content;
    }
    else {
        prefix = `Updated ${todos.length} ${todos.length === 1 ? 'todo' : 'todos'}`;
        icon = <ListTodo className="size-3 shrink-0 text-(--browser-chrome-icon)"/>;
        todoName = '';
    }
    return (<div ref={anchorRef} className="relative flex min-w-0 items-center gap-1.5 text-sm text-(--browser-chrome-icon)" onMouseEnter={() => setShowPopup(true)} onMouseLeave={() => setShowPopup(false)}>
      <span className="shrink-0">{prefix}</span>
      {icon}
      {todoName && <span className="truncate">{todoName}</span>}
      {showPopup && <TodoPopup todos={todos} anchorRef={anchorRef}/>}
    </div>);
}
export function TodosToolPresentation({ active, globalIsStreaming: _globalIsStreaming, todos, totalCount = todos.length, merge }) {
    if (active && todos.length === 0)
        return null;
    if (merge) {
        return <TodosUpdateView todos={todos} totalCount={totalCount}/>;
    }
    return <TodosCreationView active={active} todos={todos} totalCount={totalCount}/>;
}
