namespace CalendarNotes.Plugin.Models
{
    public sealed class Note
    {
        public string Id { get; set; }

        public string Date { get; set; }

        public string Title { get; set; }

        public string Content { get; set; }

        public string UpdatedAt { get; set; }

        public string DisplayTitle
        {
            get { return string.IsNullOrWhiteSpace(Title) ? "（无标题）" : Title; }
        }
    }
}
