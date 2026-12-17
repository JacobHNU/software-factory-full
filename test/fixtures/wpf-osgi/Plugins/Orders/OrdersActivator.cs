using UIShell.OSGi;

namespace Demo.Plugins.Orders
{
    public class OrdersActivator : IBundleActivator
    {
        public void Start(IBundleContext context)
        {
            context.AddService(typeof(IOrderQuery), new OrderQuery());
        }

        public void Stop(IBundleContext context)
        {
        }
    }

    public interface IOrderQuery
    {
    }

    public class OrderQuery : IOrderQuery
    {
    }
}
