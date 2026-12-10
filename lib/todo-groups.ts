/** Group To Do tasks using calendar dates in the viewer's local time zone. */
export function groupTodo<T extends {dueDate:string|null}>(tasks:T[],today:Date){
 const threshold=new Date(today.getFullYear(),today.getMonth(),today.getDate()+30);
 const cutoff=[threshold.getFullYear(),String(threshold.getMonth()+1).padStart(2,'0'),String(threshold.getDate()).padStart(2,'0')].join('-');
 const current:T[]=[],upcoming:T[]=[];
 for(const task of tasks)(task.dueDate&&task.dueDate>cutoff?upcoming:current).push(task);
 // Sorting is stable, so tasks with the same date retain the board's existing order.
 upcoming.sort((a,b)=>a.dueDate!.localeCompare(b.dueDate!));
 return {current,upcoming};
}
