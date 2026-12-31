namespace Desk;
public interface ITaskStore
{
    bool Exists(string title);
    Task SaveAsync(string title, string path);
}
public class TaskStore : ITaskStore
{
    private readonly List<string> _items = new();
    public bool Exists(string title) => _items.Contains(title);
    public async Task SaveAsync(string title, string path) { _items.Add(title); await Task.CompletedTask; }
}
public class Notifier
{
    public void Warn(string text) { Console.WriteLine(text); }
    public void Done() { Console.Beep(); }
}
