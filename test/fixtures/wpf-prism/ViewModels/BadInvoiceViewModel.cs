namespace Demo.ViewModels
{
    public class BadInvoiceViewModel
    {
        public string Title { get; set; } = "";

        public void Save()
        {
            Title = "saved";
        }
    }
}
