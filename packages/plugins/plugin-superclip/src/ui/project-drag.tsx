import { createContext, useContext, useRef, type HTMLAttributes, type ReactElement, type ReactNode } from "react";
import { DndContext, MouseSensor, closestCenter, pointerWithin, useSensor, useSensors, type Modifier } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

const ProjectDragContext = createContext({ suppressClickUntil: { current: 0 } });
// Keep sortable blocks within the visible list when they fit.
// Longer expanded blocks scroll through the viewport as they move.
const constrainProjectDrag: Modifier = ({ transform, draggingNodeRect, activeNodeRect, containerNodeRect, scrollableAncestorRects }) => {
  const node = draggingNodeRect ?? activeNodeRect;
  const bounds = [containerNodeRect, scrollableAncestorRects[0]].filter(rect => rect != null);
  const constrained = { ...transform, x: 0, y: 0, scaleX: 1, scaleY: 1 };
  if (!node || !bounds.length) return constrained;
  const top = Math.max(...bounds.map(rect => rect.top));
  const bottom = Math.min(...bounds.map(rect => rect.bottom));
  const minY = top - node.top, maxY = bottom - node.bottom;
  if (maxY < minY) return constrained;
  return { ...constrained, y: Math.min(maxY, Math.max(minY, transform.y)) };
};
const projectDragModifiers = [constrainProjectDrag];
const projectCollision: typeof closestCenter = args => {
  const underPointer = pointerWithin(args);
  return underPointer.length ? underPointer : closestCenter(args);
};

export function ProjectDragArea({ ids, move, onActiveProjectChange, children }: {
  ids: string[];
  move(id: string, target: string): void;
  onActiveProjectChange?(projectId: string | null): void;
  children: ReactNode;
}) {
  const suppressClickUntil = useRef(0);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 8 } }));
  return (
    <ProjectDragContext.Provider value={{ suppressClickUntil }}>
      <DndContext
        sensors={sensors}
        modifiers={projectDragModifiers}
        collisionDetection={projectCollision}
        autoScroll={{ canScroll: element => element.hasAttribute("data-project-tree-scrollport") }}
        onDragStart={({ active }) => {
          suppressClickUntil.current = Infinity;
          onActiveProjectChange?.(String(active.id));
        }}
        onDragCancel={() => {
          suppressClickUntil.current = Date.now() + 250;
          onActiveProjectChange?.(null);
        }}
        onDragEnd={({ active, over }) => {
          suppressClickUntil.current = Date.now() + 250;
          onActiveProjectChange?.(null);
          if (over && active.id !== over.id) move(String(active.id), String(over.id));
        }}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>{children}</SortableContext>
      </DndContext>
    </ProjectDragContext.Provider>
  );
}

export function SortableProjectBlock({ projectId, row }: {
  projectId: string;
  row: ReactElement<HTMLAttributes<HTMLDivElement>>;
}) {
  const { setNodeRef, listeners, isDragging, transform, transition } = useSortable({ id: projectId });
  const { suppressClickUntil } = useContext(ProjectDragContext);
  return (
    <div
      {...row.props}
      ref={setNodeRef}
      data-project-dragging={isDragging || undefined}
      className={`pct-sortable-project${isDragging ? " bg-sidebar-accent cursor-grabbing" : ""}`}
      style={{
        ...row.props.style,
        transform: CSS.Translate.toString(transform),
        transition,
        zIndex: isDragging ? "var(--z-1)" : row.props.style?.zIndex,
      }}
      onMouseDown={event => {
        if ((event.target as Element).closest('button,input,select,[role="menuitem"],[role="treeitem"][aria-level="2"]')) return;
        listeners?.onMouseDown?.(event);
      }}
      onClickCapture={event => {
        if (Date.now() < suppressClickUntil.current) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        row.props.onClickCapture?.(event);
      }}
    />
  );
}
